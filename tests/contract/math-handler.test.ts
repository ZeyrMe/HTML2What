import { describe, expect, test } from 'vitest';
import { validateDiagnosticDetails } from '../../src/diagnostics/catalog';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext,
	HandlerResult,
} from '../../src/handlers/contracts';
import {
	MATH_DISPLAY_ATTR,
	MATH_ENGINE_ATTR,
	MATH_FORMAT_ATTR,
	MATH_SOURCE_ATTR,
	MATH_STATE_ATTR,
	mathRecoverHandler,
} from '../../src/handlers/math/recover-handler';
import { validateHandlerResult } from '../../src/handlers/validation';
import * as publicEntry from '../helpers/legacy-facade';
import * as publicFullEntry from '../helpers/legacy-facade';

type MutableElement = {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	textContent: string;
};

type MutableText = { nodeKind: 'text'; text: string };

function element(tagName: string, attributes: Record<string, string> = {}): MutableElement {
	return { nodeKind: 'element', tagName, attributes, childNodes: [], parent: null, textContent: '' };
}

function textNode(text: string): MutableText {
	return { nodeKind: 'text', text };
}

function mutable(node: DomElement): MutableElement {
	return node as MutableElement;
}

function setParent(node: DomNode, parent: MutableElement | null): void {
	if (node.nodeKind === 'element') mutable(node).parent = parent;
}

function detach(node: DomNode): void {
	if (node.nodeKind !== 'element' || node.parent === null) return;
	const mutableNode = mutable(node);
	const parent = mutable(node.parent);
	parent.childNodes = parent.childNodes.filter((child) => child !== node);
	mutableNode.parent = null;
}

function append(parent: MutableElement, child: DomNode): void {
	detach(child);
	parent.childNodes = [...parent.childNodes, child];
	setParent(child, parent);
}

function createAdapter(): DomAdapter {
	return {
		createElement: (tagName) => element(tagName),
		createTextNode: (text): DomTextualNode => textNode(text),
		appendChild: (parent, child) => {
			append(mutable(parent), child);
			return child;
		},
		insertBefore: (parent, child, reference) => {
			const target = mutable(parent);
			detach(child);
			const index = reference === null ? target.childNodes.length : target.childNodes.indexOf(reference);
			const at = index < 0 ? target.childNodes.length : index;
			target.childNodes = [...target.childNodes.slice(0, at), child, ...target.childNodes.slice(at)];
			setParent(child, target);
			return child;
		},
		removeChild: (parent, child) => {
			const target = mutable(parent);
			target.childNodes = target.childNodes.filter((candidate) => candidate !== child);
			setParent(child, null);
			return child;
		},
		replaceChild: (parent, next, previous) => {
			const target = mutable(parent);
			const index = target.childNodes.indexOf(previous);
			if (index >= 0) {
				detach(next);
				target.childNodes = target.childNodes.map((child, i) => (i === index ? next : child));
				setParent(previous, null);
				setParent(next, target);
			}
			return previous;
		},
		setAttribute: (target, name, value) => {
			mutable(target).attributes[name] = value;
		},
		removeAttribute: (target, name) => {
			delete mutable(target).attributes[name];
		},
	};
}

function context(adapter: DomAdapter): HandlerContext {
	return { adapter, params: {}, sourceUrl: 'https://example.test/article' };
}

function elementChildren(node: MutableElement): MutableElement[] {
	return node.childNodes.filter((child): child is MutableElement => child.nodeKind === 'element');
}

function textContent(node: MutableElement): string {
	return node.childNodes
		.map((child) =>
			child.nodeKind === 'element' ? textContent(mutable(child)) : child.text,
		)
		.join('');
}

function treeSignature(node: MutableElement): unknown {
	return {
		tagName: node.tagName,
		attributes: { ...node.attributes },
		children: node.childNodes.map((child) =>
			child.nodeKind === 'element' ? treeSignature(mutable(child)) : { text: child.text },
		),
	};
}

function validate(result: HandlerResult): void {
	const checked = validateHandlerResult(result, { stage: 'recover' });
		expect(checked.ok).toBe(true);
	for (const diagnostic of result.diagnostics) {
		const detailCheck = validateDiagnosticDetails(diagnostic.code, diagnostic.details);
		expect(detailCheck.ok).toBe(true);
	}
}

describe('RFC-4402 Story B unified math recover handler', () => {
	test('recovers exact KaTeX annotation, removes visual and assistive duplicates, and protects payload', () => {
		const root = element('section');
		const candidate = element('span', { class: 'katex katex-display' });
		const mathml = element('span', { class: 'katex-mathml', style: 'display:none' });
		const math = element('math');
		const semantics = element('semantics');
		const annotation = element('annotation', { encoding: 'application/x-tex' });
		annotation.textContent = 'x^2';
		append(semantics, annotation);
		append(math, semantics);
		append(mathml, math);
		const visual = element('span', { class: 'katex-html', 'aria-hidden': 'true' });
		visual.textContent = 'x2';
		append(candidate, mathml);
		append(candidate, visual);
		append(root, candidate);
		const adapter = createAdapter();
		const result = mathRecoverHandler.run(candidate, context(adapter));

		validate(result);
		expect(mathRecoverHandler.applies(candidate, context(adapter))).toBe(true);
		expect(result).toMatchObject({ changed: true, status: 'applied', diagnostics: [] });
		expect(result.provenance[0]).toMatchObject({ status: 'exact', handlerId: 'math.recover' });
		expect(result.provenance[0]?.evidence?.[0]?.summary).toBe('x^2');
		expect(result.protectedElements).toHaveLength(1);
		const recovered = elementChildren(root)[0];
		expect(recovered?.attributes).toMatchObject({
			[MATH_STATE_ATTR]: 'recovered',
			[MATH_SOURCE_ATTR]: 'exact',
			[MATH_FORMAT_ATTR]: 'latex',
			[MATH_DISPLAY_ATTR]: 'block',
			[MATH_ENGINE_ATTR]: 'katex',
		});
		expect(recovered && textContent(recovered)).toBe('x^2');
		expect(recovered && elementChildren(recovered)).toHaveLength(0);
	});

	test('reconstructs MathJax CHTML and emits a single block MathML payload', () => {
		const root = element('section');
		const candidate = element('mjx-container', { class: 'MathJax', display: 'true' });
		const math = element('mjx-math', { display: 'true' });
		const mi = element('mjx-mi');
		const glyph = element('mjx-c');
		glyph.textContent = 'x';
		mi.textContent = 'x';
		append(mi, glyph);
		append(math, mi);
		append(candidate, math);
		append(root, candidate);
		const adapter = createAdapter();
		const result = mathRecoverHandler.run(candidate, context(adapter));

		validate(result);
		expect(result.provenance[0]?.status).toBe('reconstructed');
		const recovered = elementChildren(root)[0];
		expect(recovered?.tagName).toBe('div');
		expect(recovered?.attributes).toMatchObject({
			[MATH_SOURCE_ATTR]: 'reconstructed',
			[MATH_FORMAT_ATTR]: 'mathml',
			[MATH_DISPLAY_ATTR]: 'block',
			[MATH_ENGINE_ATTR]: 'mathjax-v3',
		});
		expect(textContent(recovered as MutableElement)).toContain('<math');
	});

	test('removes a same-formula MathJax TeX script when the rendered sibling is recovered', () => {
		const root = element('section');
		const rendered = element('mjx-container', { class: 'MathJax' });
		const math = element('mjx-math');
		const mi = element('mjx-mi');
		const glyph = element('mjx-c');
		glyph.textContent = 'x';
		mi.textContent = 'x';
		append(mi, glyph);
		append(math, mi);
		append(rendered, math);
		const script = element('script', { type: 'math/tex' });
		script.textContent = 'x';
		append(root, rendered);
		append(root, script);
		const result = mathRecoverHandler.run(rendered, context(createAdapter()));

		validate(result);
		expect(result.provenance[0]?.status).toBe('exact');
		expect(elementChildren(root)).toHaveLength(1);
		expect(elementChildren(root)[0]?.attributes[MATH_STATE_ATTR]).toBe('recovered');
	});

	test('keeps failed image formulas as protected image fallbacks with audited diagnostics', () => {
		const image = element('img', { class: 'latex', src: 'https://example.test/equation.png' });
		const adapter = createAdapter();
		const result = mathRecoverHandler.run(image, context(adapter));

		validate(result);
		expect(result).toMatchObject({ changed: true, status: 'applied' });
		expect(image.tagName).toBe('img');
		expect(image.attributes[MATH_STATE_ATTR]).toBe('fallback-image');
		expect(result.diagnostics[0]).toMatchObject({
			code: 'NORMALIZE_MATH_CONVERSION_FAILED',
			details: { direction: 'math-recover:image-fallback' },
		});
		expect(result.provenance[0]?.status).toBe('failed');
		expect(result.protectedElements?.[0]?.reason).toBe('verbatim');
	});

	test('handles failed visual math, tagged equations, and malformed input without throwing', () => {
		const visual = element('div', { class: 'MathJax_SVG' });
		const svg = element('svg');
		append(visual, svg);
		const adapter = createAdapter();
		const failed = mathRecoverHandler.run(visual, context(adapter));
		validate(failed);
		expect(failed.diagnostics[0]).toMatchObject({
			code: 'NORMALIZE_MATH_CONVERSION_FAILED',
			details: { direction: 'math-recover:kept-visual' },
		});
		expect(visual.attributes[MATH_STATE_ATTR]).toBe('failed');

		const tagged = element('span', { class: 'katex' });
		const tag = element('span', { class: 'tag' });
		tag.textContent = '(1)';
		const annotation = element('annotation', { encoding: 'application/x-tex' });
		annotation.textContent = 'y=x';
		append(tagged, annotation);
		append(tagged, tag);
		const taggedResult = mathRecoverHandler.run(tagged, context(adapter));
		validate(taggedResult);
		expect(textContent(tagged)).toBe('y=x');
		expect(textContent(tagged)).not.toContain('(1)');

		const malformed = { nodeKind: 'text', text: 'not an element' };
		expect(() => mathRecoverHandler.run(malformed as never, context(adapter))).not.toThrow();
	});

	test('is idempotent and does not mutate public API exports', () => {
		const root = element('section');
		const candidate = element('math', { display: 'inline' });
		const annotation = element('annotation', { encoding: 'application/x-tex' });
		annotation.textContent = 'a+b';
		append(candidate, annotation);
		append(root, candidate);
		const adapter = createAdapter();
		const first = mathRecoverHandler.run(candidate, context(adapter));
		const recovered = elementChildren(root)[0];
		expect(recovered).toBeDefined();
		const before = JSON.stringify(treeSignature(root));
		const second = mathRecoverHandler.run(recovered as MutableElement, context(adapter));
		validate(first);
		validate(second);
		expect(second).toMatchObject({ changed: false, status: 'skipped', diagnostics: [], provenance: [] });
		expect(JSON.stringify(treeSignature(root))).toBe(before);
		expect(mathRecoverHandler.applies(recovered as DomElement, context(adapter))).toBe(false);

		expect(Object.prototype.hasOwnProperty.call(publicEntry, 'mathRecoverHandler')).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(publicFullEntry, 'mathRecoverHandler')).toBe(false);
	});
});
