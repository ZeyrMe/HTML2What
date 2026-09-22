import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { DomElement, DomNode, DomTextualNode } from '../../src/handlers/contracts';
import {
	MAX_MATH_EVIDENCE_NODES,
	looksLikeMathElement,
	readMathEvidence,
} from '../../src/handlers/math/evidence-reader';

interface StructuralNode {
	nodeType?: number;
	tagName?: string;
	attributes?: Iterable<{ name?: unknown; value?: unknown }>;
	childNodes?: Iterable<unknown>;
	textContent?: unknown;
}

interface MutableElement {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	textContent: string;
}

function snapshot(node: unknown, parent: MutableElement | null = null): DomNode {
	const source = node as StructuralNode;
	if (source.nodeType !== 1) {
		const textual: DomTextualNode = {
			nodeKind: source.nodeType === 4 ? 'cdata-section' : source.nodeType === 8 ? 'comment' : 'text',
			text: String(source.textContent ?? ''),
		};
		return textual;
	}

	const attributes: Record<string, string> = {};
	for (const attribute of source.attributes ?? []) {
		if (typeof attribute.name === 'string' && typeof attribute.value === 'string') {
			attributes[attribute.name] = attribute.value;
		}
	}
	const element: MutableElement = {
		nodeKind: 'element',
		tagName: String(source.tagName ?? '').toLowerCase(),
		attributes,
		childNodes: [],
		parent,
		textContent: String(source.textContent ?? ''),
	};
	element.childNodes = Array.from(source.childNodes ?? [], child => snapshot(child, element));
	return element;
}

function portFromHtml(html: string, selector = 'body'): DomElement {
	const document = parseLinkedomHTML(`<!doctype html><html><body>${html}</body></html>`);
	const element = document.querySelector(selector);
	if (!element) throw new Error(`selector '${selector}' did not match`);
	return snapshot(element) as DomElement;
}

function readHtml(html: string, selector: string): ReturnType<typeof readMathEvidence> {
	return readMathEvidence(portFromHtml(html, selector));
}

describe('RFC-4402 Story A math evidence reader', () => {
	test('prioritizes exact KaTeX annotation over hidden MathML and preserves hidden evidence', () => {
		const result = readHtml(
			'<span class="katex"><span class="katex-mathml" style="display:none"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">x2</span></span>',
			'.katex',
		);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.primaryIndex).toBe(0);
		expect(result.value.sourceKind).toBe('exact');
		expect(result.value.engine).toBe('katex');
		expect(result.value.representations[0]).toMatchObject({
			kind: 'katex-annotation',
			format: 'latex',
			payload: 'x^2',
			sourceKind: 'exact',
		});
		expect(result.value.representations.some(rep => rep.kind === 'katex-mathml' && rep.hidden)).toBe(true);
		expect(result.value.representations.some(rep => rep.hiddenReason !== undefined)).toBe(true);
	});

	test('reads native MathML and explicit display semantics without mutating the input', () => {
		const html = '<math display="block" alttext="x^2" style="display:none"><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math>';
		const document = parseLinkedomHTML(`<!doctype html><html><body>${html}</body></html>`);
		const before = document.documentElement.outerHTML;
		const element = document.querySelector('math');
		if (!element) throw new Error('math element missing');
		const result = readMathEvidence(snapshot(element));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value).toMatchObject({ display: 'block', engine: 'mathml', sourceKind: 'exact' });
		expect(result.value.representations[0]).toMatchObject({ kind: 'native-mathml', altText: 'x^2', hidden: true });
		expect(document.documentElement.outerHTML).toBe(before);
	});

	test('reads MathJax TeX scripts and reconstructs CHTML render trees', () => {
		const script = readHtml('<script type="math/tex; mode=display">\\frac{a}{b}</script>', 'script');
		expect(script).toMatchObject({ ok: true, value: { display: 'block', engine: 'unknown' } });
		if (script.ok) expect(script.value.representations[0]).toMatchObject({ kind: 'mathjax-tex-script', payload: '\\frac{a}{b}' });

		const chtml = readHtml(
			'<mjx-container class="MathJax" display="true"><mjx-math display="true"><mjx-mi><mjx-c>x</mjx-c></mjx-mi></mjx-math></mjx-container>',
			'mjx-container',
		);
		expect(chtml).toMatchObject({ ok: true, value: { engine: 'mathjax-v3', sourceKind: 'reconstructed' } });
		if (chtml.ok) expect(chtml.value.representations.some(rep => rep.kind === 'mathjax-chtml-mathml')).toBe(true);
	});

	test('honors explicit math-block and math-inline container classes', () => {
		const block = readHtml('<span class="math-block" data-math="x^2"><span class="katex">x2</span></span>', 'span');
		const inline = readHtml('<span class="math-inline" data-math="x^2"><span class="katex">x2</span></span>', 'span');

		expect(block).toMatchObject({ ok: true, value: { display: 'block' } });
		expect(inline).toMatchObject({ ok: true, value: { display: 'inline' } });
	});

	test('treats a block math wrapper as display while inline wrappers stay inline', () => {
		const block = readHtml('<div class="math"><span class="katex">x2</span></div>', 'div');
		const inline = readHtml('<span class="math"><span class="katex">x2</span></span>', 'span');

		expect(block).toMatchObject({ ok: true, value: { display: 'block' } });
		expect(inline).toMatchObject({ ok: true, value: { display: 'inline' } });
	});

	test('prefers image alt LaTeX and retains reconstructed src evidence', () => {
		const result = readHtml(
			'<img class="latex" alt="\\alpha + \\beta" src="https://img.example/latex.php?latex=%5Cgamma%20%2B%20%5Cdelta">',
			'img',
		);

		expect(result).toMatchObject({ ok: true, value: { engine: 'image', sourceKind: 'exact' } });
		if (result.ok) {
			expect(result.value.representations[0]).toMatchObject({ kind: 'image-alt-latex', payload: '\\alpha + \\beta' });
			expect(result.value.representations.some(rep => rep.kind === 'image-src-latex' && rep.sourceKind === 'reconstructed')).toBe(true);
		}
	});

	test('covers representative existing math fixtures without changing their bytes', () => {
		const fixtures = [
			['math--katex.html', '.katex'],
			['math--mathjax.html', 'mjx-container'],
			['math--mathjax-chtml-no-assistive.html', 'mjx-container'],
			['math--mathjax-tex-scripts.html', 'script[type^="math/"]'],
			['math--wikipedia-mathml.html', 'math'],
			['math--latex-image-services.html', 'img'],
			['math--small-equation-image.html', 'img'],
		] as const;

		for (const [fixture, selector] of fixtures) {
			const html = readFileSync(`tests/fixtures/${fixture}`, 'utf8');
			const document = parseLinkedomHTML(html);
			const before = document.documentElement.outerHTML;
			const candidate = document.querySelector(selector);
			if (!candidate) throw new Error(`${fixture}: selector '${selector}' missing`);
			const result = readMathEvidence(snapshot(candidate));
			expect(result.ok, fixture).toBe(true);
			if (result.ok) expect(result.value.representations.length, fixture).toBeGreaterThan(0);
			expect(document.documentElement.outerHTML, fixture).toBe(before);
		}
	});

	test('fails closed for malformed inputs and oversized trees', () => {
		for (const input of [null, undefined, 42, 'math', { nodeKind: 'text' }]) {
			const result = readMathEvidence(input);
			expect(result).toMatchObject({ ok: false, error: { code: 'not-an-element' } });
		}

		const children: DomNode[] = Array.from({ length: MAX_MATH_EVIDENCE_NODES + 1 }, () => ({
			nodeKind: 'element',
			tagName: 'mi',
			attributes: {},
			childNodes: [],
			parent: null,
			textContent: 'x',
		}));
		const oversized: DomElement = {
			nodeKind: 'element',
			tagName: 'math',
			attributes: {},
			childNodes: children,
			parent: null,
			textContent: 'x',
		};
		expect(readMathEvidence(oversized)).toMatchObject({ ok: false, error: { code: 'too-large' } });
	});

	test('exposes a structural presence check without accepting concrete DOM values', () => {
		expect(looksLikeMathElement(portFromHtml('<span data-latex="x^2">x</span>', 'span'))).toBe(true);
		expect(looksLikeMathElement(portFromHtml('<p>plain text</p>', 'p'))).toBe(false);
	});
});
