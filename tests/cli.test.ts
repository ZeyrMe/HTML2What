import { describe, expect, test, vi } from 'vitest';
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { Readable } from 'stream';
import { parseSource, createProgram, readStdin } from '../src/cli';
import { read } from '../src/api/node';
import { exportDocument } from '../src/api/export';
import * as fetchSource from '../src/fetch';

const fixturePath = join(__dirname, 'fixtures', 'general--appendix-heading.html');
const fixtureHtml = readFileSync(fixturePath, 'utf-8');

function createMockStdin(html: string, isTTY = false): NodeJS.ReadStream {
	const stdin = Readable.from([html], { encoding: 'utf8' }) as NodeJS.ReadStream;
	(stdin as NodeJS.ReadStream & { isTTY?: boolean }).isTTY = isTTY;
	return stdin;
}

test.each(['end', 'error', 'close'])('readStdin removes its listeners after %s', async event => {
	const input = new Readable({ read() {} }) as NodeJS.ReadStream;
	const unrelated = () => {};
	input.on('data', unrelated);
	const result = readStdin(input);
	input.emit('data', 'body');
	if (event === 'error') input.emit(event, new Error('broken input'));
	else input.emit(event);
	if (event === 'end') await expect(result).resolves.toBe('body');
	else await expect(result).rejects.toThrow(event === 'error' ? 'broken input' : 'closed');
	expect(input.listeners('data')).toEqual([unrelated]);
	for (const name of ['end', 'error', 'close']) expect(input.listenerCount(name)).toBe(0);
	input.off('data', unrelated);
	input.destroy();
});

/** Expected export computed through the same public read/exportDocument path. */
async function getExpected(fixture: string, format: 'html' | 'commonmark'): Promise<string> {
	// Mirror the CLI's host-owned sentinel URL for stdin/local-file input.
	const result = await read(fixture, { url: 'https://cli.invalid/' });
	if (result.status !== 'success') throw new Error('fixture read failed');
	const outcome = exportDocument(result.profile, { format });
	if (outcome.status === 'failure') throw new Error('fixture export failed');
	return outcome.output;
}

describe('CLI parseSource (canonical profile path)', () => {
	test('bot retries export the rule-filtered Profile instead of raw markdown', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'site-rules-cli-'));
		const rulesPath = join(tempDir, 'rules.json');
		writeFileSync(rulesPath, JSON.stringify([{ id: 'retry.article', match: { hostnames: ['example.test'] }, content: ['article'], remove: ['.promo'] }]));
		const fetch = vi.spyOn(fetchSource, 'fetchPage')
			.mockResolvedValueOnce('<html><body></body></html>')
			.mockResolvedValueOnce(`<html><body><article><p># Article\n\n**Keep this content** ${'Useful detail. '.repeat(100)}</p><p class="promo">Excluded promotion</p></article></body></html>`);
		try {
			const result = await parseSource('https://example.test/post', { rules: rulesPath, markdown: true });
			expect(fetch).toHaveBeenCalledTimes(2);
			expect(result.output).toContain('Keep this content');
			expect(result.output).not.toContain('Excluded promotion');
		} finally {
			fetch.mockRestore();
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	test('reads HTML from stdin and exports html by default', async () => {
		const expected = await getExpected(fixtureHtml, 'html');

		const result = await parseSource(undefined, {}, createMockStdin(fixtureHtml));

		expect(result.output).toEqual(expected);
		expect(result.output).toContain('Appendix I');
	});

	test('reads HTML from stdin when source is "-" and --json emits canonical profile/diagnostics', async () => {
		const result = await parseSource('-', { json: true }, createMockStdin(fixtureHtml));
		const parsed = JSON.parse(result.output);

		expect(parsed.profile).toBeDefined();
		expect(Array.isArray(parsed.diagnostics)).toBe(true);
		expect(Array.isArray(parsed.profile.metadata.claims)).toBe(true);
		const titleClaim = parsed.profile.metadata.claims.find((c: { key: string }) => c.key === 'title');
		expect(titleClaim.value).toBe('Article with Appendix');
		// Legacy response fields must not be fabricated.
		expect(parsed.domain).toBeUndefined();
		expect(parsed.favicon).toBeUndefined();
		expect(parsed.metaTags).toBeUndefined();
		expect(parsed.schemaOrgData).toBeUndefined();
		expect(parsed.wordCount).toBeUndefined();
		expect(parsed.content).toBeUndefined();
	});

	test('--markdown routes through the commonmark exporter', async () => {
		const expected = await getExpected(fixtureHtml, 'commonmark');

		const result = await parseSource(undefined, { markdown: true }, createMockStdin(fixtureHtml));

		expect(result.output).toEqual(expected);
	});

	test('--md is an alias for --markdown', async () => {
		const result = await parseSource(undefined, { md: true }, createMockStdin(fixtureHtml));

		expect(result.output).toContain('# Article with Appendix');
	});

	test('continues to read local HTML files', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'defuddle-cli-'));
		const filePath = join(tempDir, 'page.html');
		try {
			writeFileSync(filePath, fixtureHtml, 'utf-8');

			const expected = await getExpected(fixtureHtml, 'html');
			const result = await parseSource(filePath, {});

			expect(result.output).toEqual(expected);
		} finally {
			rmSync(tempDir, { recursive: true, force: true });
		}
	});

	test('throws a helpful error when no source is provided and stdin is a TTY', async () => {
		const stdin = createMockStdin('', true);

		await expect(parseSource(undefined, {}, stdin)).rejects.toThrow(
			'No input source provided. Pass a file path or URL, or pipe HTML to stdin.'
		);
	});

	test('throws a clear error for a page with no extractable content', async () => {
		const emptyHtml = '<!DOCTYPE html><html><head><title>Empty</title></head><body></body></html>';

		await expect(parseSource(undefined, {}, createMockStdin(emptyHtml))).rejects.toThrow(
			'No content could be extracted from stdin'
		);
	});

	test('prepends canonical frontmatter when --frontmatter is set', async () => {
		const body = await getExpected(fixtureHtml, 'html');

		const result = await parseSource(undefined, { frontmatter: true }, createMockStdin(fixtureHtml));

		expect(result.output.startsWith('---\n')).toBe(true);
		expect(result.output).toContain('title: "Article with Appendix"');
		// frontmatter block closes with --- followed by a blank line, then the body
		expect(result.output).toContain('---\n\n' + body);
		// stdin input has no URL, so no source: line is emitted
		expect(result.output).not.toContain('source:');
		// canonical frontmatter has no legacy domain/word_count fields
		expect(result.output).not.toContain('domain:');
		expect(result.output).not.toContain('word_count:');
	});

	test('prepends frontmatter to markdown output with --markdown --frontmatter', async () => {
		const body = await getExpected(fixtureHtml, 'commonmark');

		const result = await parseSource(undefined, { markdown: true, frontmatter: true }, createMockStdin(fixtureHtml));

		expect(result.output.startsWith('---\n')).toBe(true);
		expect(result.output.endsWith(body)).toBe(true);
	});

	test('omits frontmatter by default', async () => {
		const result = await parseSource(undefined, {}, createMockStdin(fixtureHtml));
		expect(result.output.startsWith('---')).toBe(false);
	});

	test('--property resolves a canonical metadata claim', async () => {
		const result = await parseSource(undefined, { property: 'title' }, createMockStdin(fixtureHtml));
		expect(result.output).toBe('Article with Appendix');
	});

	test('--property resolves a top-level profile property as JSON', async () => {
		const result = await parseSource(undefined, { property: 'metadata' }, createMockStdin(fixtureHtml));
		const parsed = JSON.parse(result.output);
		expect(Array.isArray(parsed.claims)).toBe(true);
	});

	test('--property fails with a structured error for unknown properties', async () => {
		await expect(
			parseSource(undefined, { property: 'wordCount' }, createMockStdin(fixtureHtml))
		).rejects.toThrow(
			'Unknown property "wordCount".'
		);
	});

	test('registers the --frontmatter flag with a -f alias', () => {
		const parseCommand = createProgram().commands.find((c) => c.name() === 'parse');
		const option = parseCommand?.options.find((o) => o.long === '--frontmatter');

		expect(option).toBeDefined();
		expect(option?.short).toBe('-f');
		expect(option?.attributeName()).toBe('frontmatter');
	});

	test('registers the --user-agent flag with a -u alias', () => {
		const parseCommand = createProgram().commands.find((c) => c.name() === 'parse');
		const option = parseCommand?.options.find((o) => o.long === '--user-agent');

		expect(option).toBeDefined();
		expect(option?.short).toBe('-u');
		// commander camelCases --user-agent → options.userAgent, which parseSource reads.
		expect(option?.attributeName()).toBe('userAgent');
	});
});
