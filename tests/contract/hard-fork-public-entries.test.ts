/**
 * RFC-6101 Story B — new public entry contract tests.
 *
 * The root/browser/node public entries must expose only the hard-fork
 * `read` / `exportDocument` surface plus the frozen hard-fork constants and
 * types. The legacy `Defuddle` default class, the old `DefuddleResponse`
 * projection, the old option aliases and the compat/full entries are no
 * longer public.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { parseDocument } from '../helpers';
import * as nodeEntry from '../../src/node';
import * as browserEntry from '../../src/browser';
import { readDocument } from '../../src/api/read';

const root = resolve(__dirname, '../..');
const html =
	'<!doctype html><html><head><title>Entries</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const url = 'https://example.com/entries';

const LEGACY_IDENTIFIERS = [
	'Defuddle',
	'DefuddleClass',
	'DefuddleResponse',
	'DefuddleOptions',
	'DefuddleMetadata',
	'createMarkdownContent',
	'loadRulePackage',
] as const;

describe('RFC-6101 Story B: new public entry surface', () => {
	test('root/node and browser entries expose the canonical API', () => {
		for (const entry of [nodeEntry, browserEntry]) {
			expect(typeof entry.read).toBe('function');
			expect(typeof entry.exportDocument).toBe('function');
			expect(typeof entry.isExportFormat).toBe('function');
			expect(typeof entry.isProfileSchemaVersion).toBe('function');
			expect(typeof entry.isApiErrorCode).toBe('function');
			expect(typeof entry.createApiError).toBe('function');
			expect(typeof entry.looksLikeLegacyInput).toBe('function');
			expect(Array.isArray(entry.EXPORT_FORMATS)).toBe(true);
			expect(Array.isArray(entry.PROFILE_SCHEMA_VERSIONS)).toBe(true);
			expect(Array.isArray(entry.API_ERROR_CODES)).toBe(true);
		}
	});

	test('public entries do not export legacy identifiers or a default class', () => {
		for (const entry of [nodeEntry, browserEntry]) {
			const defaultExport = (entry as { default?: unknown }).default;
			expect(defaultExport, 'no default export may remain').toBeUndefined();
			for (const identifier of LEGACY_IDENTIFIERS) {
				const value = (entry as Record<string, unknown>)[identifier];
				expect(value, `legacy identifier '${identifier}' must not be exported`).toBeUndefined();
			}
		}
	});

	test('the root/node entry reads HTML through the linkedom adapter', async () => {
		const result = await nodeEntry.read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const exported = nodeEntry.exportDocument(result.profile, { format: 'gfm' });
		expect(exported.status === 'success' || exported.status === 'lossy').toBe(true);
		if (exported.status === 'failure') return;
		expect(exported.output).toContain('Body');
	});

	test('the browser entry rejects string input without a parseHtml port', async () => {
		const result = await browserEntry.read(html, { url });
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
	});

	test('the browser entry reads string input through an injected parseHtml port', async () => {
		const parseHtml = (source: string, pageUrl?: string) => parseDocument(source, pageUrl);
		const result = await browserEntry.read(html, { url, parseHtml });
		expect(result.status).toBe('success');
	});

	test.each([nodeEntry, browserEntry])('validates options before invoking a supplied parser', async (entry) => {
		const parseHtml = vi.fn(() => parseDocument(html, url));
		const result = await entry.read(html, { url, parseHtml, unexpected: true } as never);
		expect(result).toMatchObject({ status: 'failure', error: { code: 'READ_INPUT_INVALID' } });
		expect(parseHtml).not.toHaveBeenCalled();
	});

	test.each([nodeEntry, browserEntry])('rejects invalid parser values as input failures', async (entry) => {
		const result = await entry.read(html, { url, parseHtml: 'invalid' } as never);
		expect(result).toMatchObject({
			status: 'failure',
			error: { code: 'READ_INPUT_INVALID' },
			issues: [{ code: 'parse-html-not-a-function' }],
		});
	});

	test.each([nodeEntry, browserEntry])('maps parser errors through the same read boundary', async (entry) => {
		const result = await entry.read(html, { url, parseHtml: () => { throw new Error('parser failed'); } });
		expect(result).toMatchObject({ status: 'failure', error: { code: 'READ_FAILED' } });
	});

	test('a supplied parser works without loading the optional default parser', async () => {
		const loadParser = vi.fn(async () => { throw new Error('optional dependency missing'); });
		const supplied = await readDocument(html, { url, parseHtml: () => parseDocument(html, url) }, loadParser);
		expect(supplied.status).toBe('success');
		expect(loadParser).not.toHaveBeenCalled();
		const missing = await readDocument(html, { url }, loadParser);
		expect(missing).toMatchObject({ status: 'failure', error: { code: 'READ_FAILED' } });
	});

	test('the browser entry reads a Document directly and returns the new union', async () => {
		const doc = parseDocument(html, url);
		const result = await browserEntry.read(doc);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(Object.isFrozen(result.profile)).toBe(true);
		// No DefuddleResponse shape may escape a public entry.
		expect('content' in result).toBe(false);
		expect('contentMarkdown' in result).toBe(false);
		expect('wordCount' in result).toBe(false);
	});

	test('old read option aliases are rejected instead of translated', async () => {
		const withLegacyOption = await nodeEntry.read(html, {
			url,
			useAsync: false,
		} as never);
		expect(withLegacyOption.status).toBe('failure');
		if (withLegacyOption.status !== 'failure') return;
		expect(withLegacyOption.error.code).toBe('READ_INPUT_INVALID');

		const withMarkdownOption = await nodeEntry.read(html, {
			url,
			markdown: true,
		} as never);
		expect(withMarkdownOption.status).toBe('failure');
		if (withMarkdownOption.status !== 'failure') return;
		expect(withMarkdownOption.error.code).toBe('READ_INPUT_INVALID');
	});

	test('legacy response inputs are rejected at the entry boundary', async () => {
		const legacyResponse = {
			title: 'Legacy',
			content: '<p>Body</p>',
			wordCount: 2,
			site: 'example.com',
		};
		const result = await nodeEntry.read(legacyResponse as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('LEGACY_INPUT_REJECTED');
	});

	test('the old compat and full entry sources are deleted', () => {
		expect(existsSync(resolve(root, 'src/hardfork.ts')), 'src/hardfork.ts must be gone').toBe(false);
		expect(existsSync(resolve(root, 'src/hard-fork')), 'src/hard-fork must be gone').toBe(false);
		expect(existsSync(resolve(root, 'src/public')), 'src/public must be gone').toBe(false);
	});
});
