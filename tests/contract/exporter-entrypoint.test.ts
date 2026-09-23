import { existsSync, readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { Defuddle } from '../helpers/legacy-defuddle';
import { parseDocument } from '../helpers';

const root = __dirname.replace(/\/tests\/contract$/, '');

const html = '<!doctype html><html><head><title>Entrypoint</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const pageUrl = 'https://example.com/entrypoint';

describe('RFC-6101 Story C exporter entrypoints', () => {
	test('the legacy markdown flavor, bridge and renderer are gone', () => {
		expect(existsSync(`${root}/src/markdown.ts`)).toBe(false);
		expect(existsSync(`${root}/src/exporters/legacy-markdown`)).toBe(false);
		expect(existsSync(`${root}/src/exporters/legacy-markdown.ts`)).toBe(false);
		expect(existsSync(`${root}/src/stages/normalize/markdown-export-bridge.ts`)).toBe(false);
	});

	test('the markdown test path routes through the hard-fork exporter registry', async () => {
		const markdown = await Defuddle(parseDocument(html, pageUrl), pageUrl, { markdown: true, url: pageUrl });
		expect(markdown.content).toBe('## Title\n\nBody **text**.');

		const separate = await Defuddle(parseDocument(html, pageUrl), pageUrl, { separateMarkdown: true });
		expect(separate.content).toContain('<h2>Title</h2>');
		expect(separate.contentMarkdown).toBe('## Title\n\nBody **text**.');
	});
});
