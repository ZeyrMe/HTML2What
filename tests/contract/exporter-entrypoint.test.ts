import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import Defuddle from '../../src/index.full';
import { Defuddle as nodeDefuddle } from '../../src/node';
import { parseDocument } from '../helpers';

const root = __dirname.replace(/\/tests\/contract$/, '');

function readSource(relativePath: string): string {
	return readFileSync(`${root}/${relativePath}`, 'utf8');
}

const html = '<!doctype html><html><head><title>Entrypoint</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const pageUrl = 'https://example.com/entrypoint';

describe('RFC-5102 Story C exporter entrypoints', () => {
	test('full and node entrypoints route markdown through the Profile bridge', () => {
		for (const relativePath of ['src/index.full.ts', 'src/node.ts']) {
			const source = readSource(relativePath);
			expect(source).toContain('renderMarkdownThroughProfile');
			expect(source).not.toContain('LegacyMarkdownExporter');
			expect(source).not.toContain('createNormalizedHtml');
			expect(source).not.toContain('toMarkdown');
		}
	});

	test('full entrypoint preserves markdown and separateMarkdown response semantics', () => {
		const markdown = new Defuddle(parseDocument(html, pageUrl), { markdown: true, url: pageUrl }).parse();
		expect(markdown.content).toBe('## Title\n\nBody **text**.');

		const separate = new Defuddle(parseDocument(html, pageUrl), { separateMarkdown: true, url: pageUrl }).parse();
		expect(separate.content).toContain('<h2>Title</h2>');
		expect(separate.contentMarkdown).toBe('## Title\n\nBody **text**.');
	});

	test('node entrypoint preserves markdown and separateMarkdown response semantics', async () => {
		const markdown = await nodeDefuddle(parseDocument(html, pageUrl), pageUrl, { markdown: true });
		expect(markdown.content).toBe('## Title\n\nBody **text**.');

		const separate = await nodeDefuddle(parseDocument(html, pageUrl), pageUrl, { separateMarkdown: true });
		expect(separate.content).toContain('<h2>Title</h2>');
		expect(separate.contentMarkdown).toBe('## Title\n\nBody **text**.');
	});
});
