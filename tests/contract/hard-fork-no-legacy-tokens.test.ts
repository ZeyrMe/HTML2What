import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import { parseDocument } from '../helpers';

const url = 'https://example.com/no-legacy-tokens';
const articleLead = 'This article contains enough ordinary prose to establish a canonical content root before the embedded case is processed. ';

describe('RFC-6201 Story C — legacy token retirement', () => {
	test('fail-closed: the canonical builder has no legacy token implementation', () => {
		const source = readFileSync('src/stages/normalize/build-content.ts', 'utf8');
		expect(source).not.toMatch(/protect(?:Vimeo|DataImages|Svg|TableCell|Layout|Loose|XArticle)/);
		expect(source).not.toMatch(/%%DEF(?:DATA|LAYOUT|VIMEO|MATHJAX|TABLE|SVG|X-)/);
		expect(source).not.toContain('inlineRestorations');
		expect(source).not.toContain('markdown-export-bridge');
	});

	test.each([
		['vimeo iframe', '<iframe src="https://player.vimeo.com/video/123" title="video"></iframe>'],
		['data image', '<img src="data:image/png;base64,AAAA" alt="pixel">'],
		['ordinary svg', '<svg viewBox="0 0 10 10"><path d="M0 0h1v1z"></path></svg>'],
		['table code', '<table><tr><td><pre><code>const value = 1;</code></pre></td></tr></table>'],
		['loose math', '<div><span data-defuddle-math-display="inline" data-defuddle-math-engine="mathjax-v3">x</span></div>'],
		['x article empty block', '<article class="x-article"><div><meta name="author" content="A"></div><p>Body</p></article>'],
	])('does not leak %%DEF tokens for %s', async (_name, fragment) => {
		const html = `<!doctype html><html><body><article><h1>Token retirement</h1><p>${articleLead}</p>${fragment}<p>${articleLead}</p></article></body></html>`;
		const result = await read(parseDocument(html, url), { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const profileText = JSON.stringify(result.profile);
		expect(profileText).not.toContain('%%DEF');
		const exported = exportDocument(result.profile, { format: 'html' });
		expect(exported.status).not.toBe('failure');
		if (exported.status !== 'failure') expect(exported.output).not.toContain('%%DEF');
	});
});
