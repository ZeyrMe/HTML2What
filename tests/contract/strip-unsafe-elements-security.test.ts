import { describe, expect, test } from 'vitest';
import { stripUnsafeElements } from '../../src/dom/strip-unsafe-elements';
import { parseDocument } from '../helpers';

function body(html: string): HTMLElement {
	const doc = parseDocument(`<html><body>${html}</body></html>`);
	return doc.body;
}

describe('RFC-6201 — stripUnsafeElements security module contract', () => {
	test('null root returns false', () => {
		expect(stripUnsafeElements(null)).toBe(false);
	});

	test('unsafe root elements are neutralized and reported as unsafe', () => {
		const root = body('<template id="tpl" class="x"><span>inner</span></template>');
		const unsafe = stripUnsafeElements(root.firstElementChild as HTMLElement);
		expect(unsafe).toBe(true);
		const tpl = root.firstElementChild as HTMLTemplateElement;
		expect(tpl.attributes.length).toBe(0);
		expect(tpl.childNodes.length).toBe(0);
		// Template content is neutralized too (mutation-XSS guard).
		expect(tpl.content.childNodes.length).toBe(0);
	});

	test('math script roots remain safe', () => {
		const root = body('<script type="math/tex">x^2</script>');
		const unsafe = stripUnsafeElements(root.firstElementChild as HTMLElement);
		expect(unsafe).toBe(false);
	});

	test('descendant dangerous elements are removed; math scripts survive', () => {
		const el = body(
			'<div>' +
			'<script>bad()</script>' +
			'<script type="math/tex">x</script>' +
			'<style>a{}</style><noscript>n</noscript><template><i>t</i></template>' +
			'<frame><frameset></frameset><object></object><embed><applet></applet><base href="x">' +
			'<svg><animate></animate><set></set><animatemotion></animatemotion>' +
			'<animatetransform></animatetransform><animatecolor></animatecolor><discard></discard></svg>' +
			'<p>keep</p>' +
			'</div>'
		);
		stripUnsafeElements(el.firstElementChild as HTMLElement);
		const html = (el.firstElementChild as HTMLElement).innerHTML;
		expect(html).not.toMatch(/<(script(?! type)|style|noscript|template|frame|frameset|object|embed|applet|base)\b/i);
		expect(html).not.toMatch(/<(animate|set|animatemotion|animatetransform|animatecolor|discard)\b/i);
		expect(html).toContain('math/tex');
		expect(html).toContain('<p>keep</p>');
	});

	test('event handlers, srcdoc, and dangerous URLs are removed; safe URLs kept', () => {
		const el = body(
			'<div onclick="x()" ONMOUSEOVER="y()">' +
			'<iframe srcdoc="<script>"></iframe>' +
			'<a href="javascript:alert(1)">js</a>' +
			'<a href="https://ok.example/a">ok</a>' +
			'<form action="javascript:x"><button formaction="javascript:y"></button></form>' +
			'<img src="data:image/png;base64,AAAA">' +
			'</div>'
		);
		const root = el.firstElementChild as HTMLElement;
		stripUnsafeElements(root);
		expect(root.getAttribute('onclick')).toBeNull();
		expect(root.getAttribute('onmouseover')).toBeNull();
		const iframe = root.querySelector('iframe')!;
		expect(iframe.getAttribute('srcdoc')).toBeNull();
		expect(root.querySelectorAll('a')[0]!.getAttribute('href')).toBeNull();
		expect(root.querySelectorAll('a')[1]!.getAttribute('href')).toBe('https://ok.example/a');
		expect(root.querySelector('form')!.getAttribute('action')).toBeNull();
		expect(root.querySelector('button')!.getAttribute('formaction')).toBeNull();
		// Inline image data: URIs are allowed.
		expect(root.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,AAAA');
	});

	test('iframes remain but iframe data: src is rejected', () => {
		const el = body('<iframe src="data:text/html,<script>alert(1)</script>"></iframe>');
		stripUnsafeElements(el.firstElementChild as HTMLElement);
		const iframe = el.querySelector('iframe')!;
		expect(iframe).not.toBeNull();
		expect(iframe.getAttribute('src')).toBeNull();
	});

	test('root attributes are sanitized too (outerHTML serialization path)', () => {
		const el = body('<div onclick="x()" data-keep="1"></div>');
		const root = el.firstElementChild as HTMLElement;
		const unsafe = stripUnsafeElements(root);
		expect(unsafe).toBe(false);
		expect(root.getAttribute('onclick')).toBeNull();
		expect(root.getAttribute('data-keep')).toBe('1');
	});
});
