import { describe, expect, test } from 'vitest';
import { createMarkdownContent } from '../../src/markdown';
import { LegacyMarkdownExporter } from '../../src/exporters/legacy-markdown';
import { createNormalizedHtml } from '../../src/exporters/contracts';

const exporter = new LegacyMarkdownExporter();

describe('RFC-2301 Story B legacy markdown exporter', () => {
	test('accepts normalized HTML and returns markdown media metadata', () => {
		const html = '<article><h1>Title</h1><p>Body <strong>text</strong>.</p></article>';
		const result = exporter.export(createNormalizedHtml(html));

		expect(result.mediaType).toBe('text/markdown');
		expect(result.output).toContain('Body **text**.');
		expect(result.diagnostics).toEqual([]);
	});

	test('preserves the legacy renderer for code, math, tables, links and images', () => {
		const html = [
			'<article>',
			'<pre><code>const value = 1;</code></pre>',
			'<p><a href="https://example.com">link</a><img src="https://example.com/image.png" alt="diagram"></p>',
			'<p><span data-latex="x^2">x2</span></p>',
			'<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>',
			'</article>'
		].join('');

		const expected = createMarkdownContent(html, '');
		const actual = exporter.export(createNormalizedHtml(html)).output;

		expect(actual).toBe(expected);
		expect(actual).toContain('```');
		expect(actual).toContain('| A | B |');
	});

	test('keeps footnotes, callouts and unknown-element fallback behavior', () => {
		const html = [
			'<article>',
			'<blockquote class="callout"><p>Note</p></blockquote>',
			'<p>Claim<sup id="fnref-1"><a href="#fn-1">1</a></sup></p>',
			'<aside data-unknown="true">Fallback text</aside>',
			'<div id="fn-1">Footnote text</div>',
			'</article>'
		].join('');

		const expected = createMarkdownContent(html, '');
		const actual = exporter.export(createNormalizedHtml(html)).output;

		expect(actual).toBe(expected);
		expect(actual).toContain('Fallback text');
	});

	test('uses explicit legacy flavor options without changing output', () => {
		const html = createNormalizedHtml('<p>Legacy output</p>');
		const defaultResult = exporter.export(html);
		const explicitResult = exporter.export(html, { flavor: 'legacy-markdown', includeFrontmatter: false });

		expect(explicitResult).toEqual(defaultResult);
	});
});
