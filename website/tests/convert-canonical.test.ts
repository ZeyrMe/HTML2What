import { describe, expect, it } from 'vitest';
import { parseHtml, formatResponse } from '../src/convert';
import type { ConversionSuccess } from '../src/convert';
import { read } from '../../src/public/node';

const ARTICLE = `<!DOCTYPE html>
<html>
<head>
	<title>Canonical Article</title>
	<meta name="author" content="Ada Lovelace">
	<meta name="description" content="A canonical description">
</head>
<body>
	<article><h1>Canonical Article</h1><p>Hello <strong>world</strong>, this is content.</p></article>
</body>
</html>`;

describe('website canonical conversion contract (RFC-6201 Story D batch 2)', () => {
	it('parseHtml returns the serializable canonical read result', async () => {
		const result = await parseHtml(ARTICLE, 'https://example.com/article');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		// Canonical shape only: {profile, diagnostics}
		expect(Object.keys(result).sort()).toEqual(['diagnostics', 'profile', 'status']);
		expect(result.profile.metadata.claims.length).toBeGreaterThan(0);
		// Serializable (worker boundary)
		expect(() => JSON.stringify(result)).not.toThrow();
		const round = JSON.parse(JSON.stringify(result)) as { status: string };
		expect(round.status).toBe('success');
	});

	it('parseHtml never produces legacy DefuddleResponse fields', async () => {
		const result = await parseHtml(ARTICLE, 'https://example.com/article');
		const serialized = JSON.stringify(result);
		for (const legacy of ['contentHtml', 'wordCount', 'extractorType', 'schemaOrgData', 'metaTags']) {
			expect(serialized).not.toContain(legacy);
		}
	});

	it('parseHtml fails closed with a canonical failure on unreadable input', async () => {
		const result = await parseHtml('', 'https://example.com/');
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(typeof result.error.code).toBe('string');
		expect(Array.isArray(result.issues)).toBe(true);
	});

	it('markdown export round-trips through the gfm exporter via read', async () => {
		const readResult = await read(ARTICLE, { url: 'https://example.com/article' });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		const { exportDocument } = await import('../../src/public/export-document');
		const outcome = exportDocument(readResult.profile, {
			format: 'gfm',
			options: { common: { baseUrl: 'https://example.com/article' } },
		});
		expect(['success', 'lossy']).toContain(outcome.status);
		expect(outcome.output).toContain('Hello');
	});

	it('html export produces a body through the html exporter', async () => {
		const readResult = await read(ARTICLE, { url: 'https://example.com/article' });
		if (readResult.status !== 'success') throw new Error('read failed');
		const { exportDocument } = await import('../../src/public/export-document');
		const outcome = exportDocument(readResult.profile, { format: 'html' });
		expect(['success', 'lossy']).toContain(outcome.status);
		expect(outcome.output).toContain('Hello');
	});

	it('formatResponse builds canonical frontmatter from profile claims and emits no legacy fields', async () => {
		const readResult = await read(ARTICLE, { url: 'https://example.com/article' });
		if (readResult.status !== 'success') throw new Error('read failed');
		const { exportDocument } = await import('../../src/public/export-document');
		const outcome = exportDocument(readResult.profile, { format: 'gfm' });
		if (outcome.status === 'failure') throw new Error('export failed');
		const success: ConversionSuccess = {
			status: 'success',
			profile: readResult.profile,
			diagnostics: readResult.diagnostics,
			output: outcome.output,
			lossy: outcome.status === 'lossy',
			rawMarkdown: false,
		};
		const markdown = formatResponse(success, 'https://example.com/article');
		expect(markdown.startsWith('---\n')).toBe(true);
		expect(markdown).toContain('title: "Canonical Article"');
		expect(markdown).toContain('author: "Ada Lovelace"');
		expect(markdown).toContain('source: "https://example.com/article"');
		expect(markdown).toContain('Hello');
		// No legacy source marker, no legacy response fields
		expect(markdown).not.toContain('legacy-response');
		expect(JSON.stringify(success)).not.toContain('wordCount');
	});

	it('formatResponse handles raw-markdown output without a profile', () => {
		const raw: ConversionSuccess = {
			status: 'success',
			profile: null,
			diagnostics: [],
			output: '# Raw\n\nembedded markdown',
			lossy: false,
			rawMarkdown: true,
		};
		const markdown = formatResponse(raw, 'https://example.com/raw');
		expect(markdown).toContain('source: "https://example.com/raw"');
		expect(markdown).toContain('# Raw');
	});
});
