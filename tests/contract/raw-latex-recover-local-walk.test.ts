import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { wrapRawLatexDelimiters } from '../../src/stages/recover/raw-latex';
import { parseDocument } from '../helpers';

const sourcePath = join(__dirname, '../../src/stages/recover/raw-latex.ts');

function wrap(root: Element, document: Document): string {
	wrapRawLatexDelimiters(root, document);
	return root.innerHTML;
}

describe('RFC-6201 Story C - raw LaTeX local fast-check contract', () => {
	test('fail-closed: root fast-check is local while the document gate remains global', () => {
		const source = readFileSync(sourcePath, 'utf8');
		expect(source).toContain('function containsMathFastCheckElement');
		expect(source).toContain('function collectScripts');
		// Mixed-case MathML safety: tag checks must go through `localName`,
		// never a raw `tagName` compare, so JSDOM (`math`) and uppercasing
		// DOMs (`MATH`) both match.
		expect(source).toMatch(/child\.localName \|\| child\.tagName\.toLowerCase\(\)/);
		expect(source).not.toMatch(/child\.tagName ===/);
		expect(source).not.toContain('querySelectorAll');
		expect(source).not.toMatch(/element\.querySelector\(mathFastCheck\)/);
		expect(source).not.toContain('const mathFastCheck');
	});

	test('uses a MathJax script outside the detached root without letting outside math suppress wrapping', () => {
		const document = parseDocument(
			'<html><head><script src="https://cdn.example/mathjax.js"></script></head>' +
			'<body><div id="outside"><span class="katex">rendered</span></div>' +
			'<main><p>Formula $x^2$</p></main></body></html>',
		);
		const root = document.querySelector('main')!;

		const html = wrap(root, document);

		expect(html).toContain('data-latex="x^2"');
		expect(document.querySelector('#outside .katex')).not.toBeNull();
	});

	test('suppresses raw wrapping for every supported descendant marker', () => {
		const markers = [
			'<math>x</math>',
			'<mjx-container>x</mjx-container>',
			'<span class="MathJax">x</span>',
			'<span class="katex">x</span>',
			'<img class="latex" src="x.png">',
			'<span data-math="x^2">x</span>',
			'<span data-latex="x^2">x</span>',
			'<script type="math/tex">x^2</script>',
		];

		for (const marker of markers) {
			const document = parseDocument(
				`<html><head><script src="https://cdn.example/mathjax.js"></script></head>` +
				`<body><main>${marker}<p>Formula $x^2$</p></main></body></html>`,
			);
			const root = document.querySelector('main')!;
			const existingLatexMarkers = root.querySelectorAll('[data-latex]').length;

			wrap(root, document);
			expect(root.querySelectorAll('[data-latex]').length, marker).toBe(existingLatexMarkers);
		}
	});

	test('does not test the root element itself, matching querySelector descendant semantics', () => {
		const document = parseDocument(
			'<html><head><script src="https://cdn.example/mathjax.js"></script></head>' +
			'<body><main data-math="x^2"><p>Formula $x^2$</p></main></body></html>',
		);
		const root = document.querySelector('main')!;

		expect(wrap(root, document)).toContain('data-latex="x^2"');
	});

	test('script gate scans the whole document, including outside a detached root', () => {
		const document = parseDocument(
			'<html><head><script src="https://cdn.example/MathJax.js"></script></head>' +
			'<body><div id="outside"><p>ignored $x^2$</p></div>' +
			'<main><p>Formula $x^2$</p></main></body></html>',
		);
		const root = document.querySelector('main')!;
		root.remove();

		expect(wrap(root, document)).toContain('data-latex="x^2"');
	});

	test('script gate matches KaTeX src and inline katex config case-insensitively', () => {
		for (const script of [
			'<script src="https://cdn.example/KATEX/katex.min.js"></script>',
			'<script>window.katex = { render() {} };</script>',
			'<script>MathJax.Hub.Config({});</script>',
		]) {
			const document = parseDocument(
				`<html><head>${script}</head><body><main><p>Formula $x^2$</p></main></body></html>`,
			);
			const root = document.querySelector('main')!;
			expect(wrap(root, document), script).toContain('data-latex="x^2"');
		}
	});

	test('script gate requires src attribute presence or an inline math config, staying fail-closed', () => {
		for (const script of [
			'<script>var mathjaxMirror = 1;</script>', // text without MathJax config shape
			'<script data-src="mathjax"></script>', // attribute is not src
		]) {
			const document = parseDocument(
				`<html><head>${script}</head><body><main><p>Formula $x^2$</p></main></body></html>`,
			);
			const root = document.querySelector('main')!;
			expect(wrap(root, document), script).not.toContain('data-latex');
		}
	});

	test('a MathML marker whose tagName is uppercased by the DOM still suppresses wrapping', () => {
		const document = parseDocument(
			'<html><head><script src="https://cdn.example/mathjax.js"></script></head>' +
			'<body><main><p>Formula $x^2$</p></main></body></html>',
		);
		const root = document.querySelector('main')!;
		// Namespace-created math element: localName is `math` in every DOM,
		// tagName case varies (mixed case in JSDOM, uppercased in linkedom).
		const mathEl = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
		mathEl.textContent = 'x';
		root.insertBefore(mathEl, root.firstChild);

		expect(wrap(root, document)).not.toContain('data-latex="x^2"');
	});

	test('does not wrap inside protected containers: pre, code, script, style, svg, textarea, template', () => {
		const containers: ReadonlyArray<readonly [string, string]> = [
			['pre', 'Formula $x^2$'],
			['code', 'Formula $x^2$'],
			['script', 'Formula $x^2$'],
			['style', 'Formula $x^2$'],
			['svg', '<text>Formula $x^2$</text>'],
			['textarea', 'Formula $x^2$'],
		];
		for (const [tag, inner] of containers) {
			const document = parseDocument(
				`<html><head><script src="https://cdn.example/mathjax.js"></script></head>` +
				`<body><main><${tag}>${inner}</${tag}><p>Formula $x^2$</p></main></body></html>`,
			);
			const root = document.querySelector('main')!;
			wrap(root, document);
			// Inside the protected container: untouched.
			expect(root.querySelector(tag)?.outerHTML ?? '<missing>', tag).not.toContain('data-latex');
			// Outside it: still wrapped.
			expect(root.querySelectorAll('math[data-latex]').length, tag).toBe(1);
		}

		// Template content lives in a separate content fragment this
		// element-scoped walk never enters.
		const document = parseDocument(
			'<html><head><script src="https://cdn.example/mathjax.js"></script></head>' +
			'<body><main><template>Formula $x^2$</template><p>Formula $x^2$</p></main></body></html>',
		);
		const root = document.querySelector('main')!;
		wrap(root, document);
		// Wrapping would drop the `$…$` delimiters from the text content, so
		// keeping them proves the content fragment was never entered.
		const tpl = root.querySelector('template')!;
		const tplText = tpl.content?.textContent ?? tpl.textContent ?? '';
		expect(tplText).toContain('$x^2$');
		expect(root.querySelectorAll('math[data-latex]').length).toBe(1);
	});

	test('keeps the global script gate fail-closed when no MathJax or KaTeX script exists', () => {
		const document = parseDocument('<html><body><main><p>Formula $x^2$</p></main></body></html>');
		const root = document.querySelector('main')!;

		expect(wrap(root, document)).not.toContain('data-latex="x^2"');
	});
});
