import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { Defuddle } from '../helpers/legacy-defuddle';
import { parseDocument } from '../helpers';

const root = __dirname.replace(/\/tests\/contract$/, '');

function readSource(relativePath: string): string {
	return readFileSync(`${root}/${relativePath}`, 'utf8');
}

const html = '<!doctype html><html><head><title>Entrypoint</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const pageUrl = 'https://example.com/entrypoint';

describe('RFC-5102 Story C exporter entrypoints', () => {
	test('the internal markdown bridge routes through the Profile boundary', () => {
		const source = readSource('src/stages/normalize/markdown-export-bridge.ts');
		expect(source).toContain('renderMarkdownThroughProfile');
		expect(source).not.toContain('LegacyMarkdownExporter');
		expect(source).not.toContain('createNormalizedHtml');
	});

	test('legacy markdown response semantics are unchanged', async () => {
		const markdown = await Defuddle(parseDocument(html, pageUrl), pageUrl, { markdown: true, url: pageUrl });
		expect(markdown.content).toBe('## Title\n\nBody **text**.');

		const separate = await Defuddle(parseDocument(html, pageUrl), pageUrl, { separateMarkdown: true });
		expect(separate.content).toContain('<h2>Title</h2>');
		expect(separate.contentMarkdown).toBe('## Title\n\nBody **text**.');
	});
});
