import { existsSync, readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import { parseDocument } from '../helpers';

const root = __dirname.replace(/\/tests\/contract$/, '');

const html = '<!doctype html><html><head><title>Entrypoint</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const pageUrl = 'https://example.com/entrypoint';

// RFC-6201 Story D batch 4: the test path is the canonical contract —
// hard-fork `read` into the frozen Profile, then `exportDocument` into the
// closed format set. There is no legacy markdown option any more.
describe('RFC-6101 Story C exporter entrypoints', () => {
	test('the legacy markdown flavor, bridge and renderer are gone', () => {
		expect(existsSync(`${root}/src/markdown.ts`)).toBe(false);
		expect(existsSync(`${root}/src/exporters/legacy-markdown`)).toBe(false);
		expect(existsSync(`${root}/src/exporters/legacy-markdown.ts`)).toBe(false);
		expect(existsSync(`${root}/src/stages/normalize/markdown-export-bridge.ts`)).toBe(false);
	});

	test('the markdown test path routes read + exportDocument through the hard-fork registry', async () => {
		const readResult = await read(parseDocument(html, pageUrl), { url: pageUrl });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;

		const markdown = exportDocument(readResult.profile, { format: 'commonmark' });
		expect(markdown.status).toBe('success');
		if (markdown.status === 'success') {
			expect(markdown.output).toBe('## Title\n\nBody **text**.');
		}

		const page = exportDocument(readResult.profile, { format: 'html' });
		expect(page.status).toBe('success');
		if (page.status === 'success') {
			expect(page.output).toContain('<h2>Title</h2>');
		}
	});
});
