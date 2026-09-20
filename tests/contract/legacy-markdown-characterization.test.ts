import { describe, expect, test } from 'vitest';
import { createMarkdownContent } from '../../src/markdown';

describe('RFC-2302 Story A legacy markdown characterization', () => {
	test('freezes whitespace and escaping', () => {
		expect(createMarkdownContent('<article><p>First * item</p><p>Second _ item</p></article>', '')).toBe(
			'First \\* item\n\nSecond \\_ item'
		);
	});

	test('freezes links and images', () => {
		expect(createMarkdownContent(
			'<article><p><a href="https://example.com/page(1)" title="Page">Open</a></p><img src="https://example.com/image.png" alt="Diagram"></article>',
			''
		)).toBe('[Open](https://example.com/page\\(1\\) "Page")\n\n![Diagram](https://example.com/image.png)');
	});

	test('freezes table rendering', () => {
		expect(createMarkdownContent(
			'<article><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></article>',
			''
		)).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |');
	});

	test('freezes fenced code rendering', () => {
		expect(createMarkdownContent(
			'<article><pre><code class="language-js">const value = 1;</code></pre></article>',
			''
		)).toBe('```js\nconst value = 1;\n```');
	});

	test('freezes math rendering', () => {
		expect(createMarkdownContent('<article><p><math display="inline" data-latex="x^2">x2</math></p></article>', '')).toBe(
			'$$\nx^2\n$$'
		);
	});

	test('freezes footnote and callout fallback rendering', () => {
		expect(createMarkdownContent(
			'<article><blockquote class="callout"><p>Note</p></blockquote><p>Claim<sup id="fnref-1"><a href="#fn-1">1</a></sup></p><div id="fn-1">Footnote text</div></article>',
			''
		)).toBe('> Note\n\nClaim<sup id="fnref-1"><a href="#fn-1">1</a></sup>\n\nFootnote text');
	});

	test('freezes unknown element fallback rendering', () => {
		expect(createMarkdownContent('<article><custom-element>Fallback text</custom-element></article>', '')).toBe('Fallback text');
	});
});
