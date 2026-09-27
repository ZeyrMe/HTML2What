import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as publicEntry from '../../src/node';
import * as publicFullEntry from '../../src/browser';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext,
} from '../../src/handlers/contracts';
import {
	calloutRecoverHandler,
} from '../../src/handlers/callouts/recover-handler';
import { parseDocument } from '../helpers';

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
	readonly textContent: string;
}

function snapshot(node: unknown, parent: MutableElement | null = null): DomNode {
	const source = node as StructuralNode;
	if (source.nodeType !== 1) {
		return {
			nodeKind: source.nodeType === 8 ? 'comment' : source.nodeType === 4 ? 'cdata-section' : 'text',
			text: String(source.textContent ?? ''),
		};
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
		get textContent() {
			return this.childNodes.map(child => child.nodeKind === 'element' ? child.textContent : child.text).join('');
		},
	};
	element.childNodes = Array.from(source.childNodes ?? [], child => snapshot(child, element));
	return element;
}

function mutable(element: DomElement): MutableElement {
	return element as MutableElement;
}

function detach(child: DomNode): void {
	if (child.nodeKind !== 'element' || child.parent === null) return;
	const parent = mutable(child.parent);
	parent.childNodes = parent.childNodes.filter(candidate => candidate !== child);
	mutable(child).parent = null;
}

function adapter(): DomAdapter {
	return {
		createElement: tagName => ({
			nodeKind: 'element', tagName, attributes: {}, childNodes: [], parent: null,
			get textContent() { return this.childNodes.map(child => child.nodeKind === 'element' ? child.textContent : child.text).join(''); },
		}),
		createTextNode: (value: string): DomTextualNode => ({ nodeKind: 'text', text: value }),
		appendChild(parent, child) {
			const target = mutable(parent);
			detach(child);
			target.childNodes.push(child);
			if (child.nodeKind === 'element') mutable(child).parent = target;
			return child;
		},
		insertBefore(parent, child, reference) {
			const target = mutable(parent);
			detach(child);
			const index = reference === null ? target.childNodes.length : target.childNodes.indexOf(reference);
			target.childNodes.splice(index < 0 ? target.childNodes.length : index, 0, child);
			if (child.nodeKind === 'element') mutable(child).parent = target;
			return child;
		},
		removeChild(parent, child) {
			const target = mutable(parent);
			target.childNodes = target.childNodes.filter(candidate => candidate !== child);
			if (child.nodeKind === 'element') mutable(child).parent = null;
			return child;
		},
		replaceChild(parent, next, previous) {
			const target = mutable(parent);
			const index = target.childNodes.indexOf(previous);
			if (index >= 0) {
				detach(next);
				target.childNodes[index] = next;
				if (next.nodeKind === 'element') mutable(next).parent = target;
				if (previous.nodeKind === 'element') mutable(previous).parent = null;
			}
			return previous;
		},
		setAttribute(element, name, value) { mutable(element).attributes[name] = value; },
		removeAttribute(element, name) { delete mutable(element).attributes[name]; },
	};
}

function port(html: string): MutableElement {
	const document = parseDocument(`<!doctype html><html><body>${html}</body></html>`);
	const body = document.querySelector('body');
	if (!body) throw new Error('body missing');
	return snapshot(body) as MutableElement;
}

function firstElement(root: MutableElement): MutableElement {
	const child = root.childNodes.find(node => node.nodeKind === 'element');
	if (child?.nodeKind !== 'element') throw new Error('element missing');
	return mutable(child);
}

function context(): HandlerContext {
	return { adapter: adapter(), params: {}, sourceUrl: 'https://example.test/page' };
}

function titleOf(callout: MutableElement): string {
	const title = callout.childNodes.find(node => node.nodeKind === 'element' && node.attributes.class === 'callout-title');
	if (title?.nodeKind !== 'element') return '';
	return title.textContent;
}

describe(`RFC-6201 canonical callout recover handler (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test.each([
		['github', '<div class="markdown-alert markdown-alert-warning"><p class="markdown-alert-title">Heads up</p><p>Body</p></div>', 'warning', 'Heads up'],
		['bootstrap', '<div class="alert alert-danger"><h4 class="alert-heading">Stop</h4><p>Body</p></div>', 'danger', 'Stop'],
		['hugo', '<div class="admonition tip"><div class="admonition-title">Hint</div><div class="admonition-content"><p>Body</p></div></div>', 'tip', 'Hint'],
		['aside', '<aside class="callout-success visual-frame"><div class="callout-content"><p>Body</p></div></aside>', 'success', 'Success'],
	] as const)('standardizes %s evidence into the canonical shape', (_name, html, kind, title) => {
		const root = port(`<main>${html}</main>`);
		const candidate = firstElement(firstElement(root));
		const result = calloutRecoverHandler.run(candidate, context());
		expect(result.status).toBe('applied');
		expect(result.changed).toBe(true);
		expect(result.diagnostics).toEqual([]);
		const callout = firstElement(firstElement(root));
		expect(callout.attributes).toMatchObject({ class: 'callout', 'data-callout': kind });
		expect(titleOf(callout)).toBe(title);
		expect(callout.childNodes.every(node => node.nodeKind !== 'element' || !/(markdown-alert|alert|admonition|visual-frame|callout-success)/.test(node.attributes.class ?? ''))).toBe(true);
		expect(result.protectedElements).toEqual([{ element: callout, reason: 'verbatim' }]);
	});

	test('degrades unknown types to note with a structured diagnostic and no visual class leakage', () => {
		const root = port('<main><div class="alert alert-mystery"><p>Body</p></div></main>');
		const candidate = firstElement(firstElement(root));
		const result = calloutRecoverHandler.run(candidate, context());
		expect(result.status).toBe('applied');
		expect(result.diagnostics).toEqual([{ code: 'NORMALIZE_CALLOUT_UNKNOWN_KIND', details: { rawType: 'mystery' } }]);
		const callout = firstElement(firstElement(root));
		expect(callout.attributes['data-callout']).toBe('note');
		expect(titleOf(callout)).toBe('Note');
		expect(callout.attributes.class).toBe('callout');
	});

	test('honors explicit element title over data-callout-title and default title', () => {
		const root = port('<main><div class="alert alert-warning" data-callout-title="Attribute title"><h4 class="alert-heading">Element title</h4><p>Body</p></div></main>');
		const candidate = firstElement(firstElement(root));
		const result = calloutRecoverHandler.run(candidate, context());
		expect(result.status).toBe('applied');
		expect(titleOf(firstElement(firstElement(root)))).toBe('Element title');
	});

	test('uses data-callout-title when no explicit title element exists', () => {
		const root = port('<main><div class="alert alert-info" data-callout-title="Attribute title"><p>Body</p></div></main>');
		const candidate = firstElement(firstElement(root));
		const result = calloutRecoverHandler.run(candidate, context());
		expect(result.status).toBe('applied');
		expect(titleOf(firstElement(firstElement(root)))).toBe('Attribute title');
	});

	test('keeps collapsed Obsidian content, consumes fold chrome, and is idempotent', () => {
		const root = port('<main><div data-callout="faq" class="callout is-collapsible is-collapsed"><div class="callout-title"><div class="callout-title-inner">FAQ</div><div class="callout-fold is-collapsed">+</div></div><div class="callout-content" style="display:none;color:red"><p>Hidden body</p></div></div></main>');
		const candidate = firstElement(firstElement(root));
		const first = calloutRecoverHandler.run(candidate, context());
		expect(first).toMatchObject({ status: 'applied', changed: true, diagnostics: [] });
		expect(candidate.attributes.class).toBe('callout');
		expect(candidate.attributes['data-callout-fold']).toBe('-');
		expect(candidate.textContent).toContain('Hidden body');
		expect(candidate.childNodes.some(node => node.nodeKind === 'element' && node.attributes.class?.includes('callout-fold'))).toBe(false);
		const content = candidate.childNodes.find(node => node.nodeKind === 'element' && node.attributes.class === 'callout-content');
		expect(content?.nodeKind === 'element' ? content.attributes.style : undefined).toBe('color:red');
		const before = JSON.stringify(candidate, (key, value: unknown) => key === 'parent' ? undefined : value);
		const second = calloutRecoverHandler.run(candidate, context());
		expect(second).toMatchObject({ status: 'skipped', changed: false, diagnostics: [] });
		expect(JSON.stringify(candidate, (key, value: unknown) => key === 'parent' ? undefined : value)).toBe(before);
	});

	test('fails closed for a detached candidate root without mutating it', () => {
		const document = parseDocument('<!doctype html><html><body><div class="markdown-alert markdown-alert-note"><p>Body</p></div></body></html>');
		const source = document.querySelector('div');
		if (!source) throw new Error('candidate missing');
		const candidate = snapshot(source) as MutableElement;
		const before = JSON.stringify(candidate, (key, value: unknown) => key === 'parent' ? undefined : value);
		const result = calloutRecoverHandler.run(candidate, context());
		expect(result).toMatchObject({ status: 'failed', changed: false, diagnostics: [{ code: 'PIPELINE_RECOVER_FAILED' }] });
		expect(JSON.stringify(candidate, (key, value: unknown) => key === 'parent' ? undefined : value)).toBe(before);
	});

	// ---------------------------------------------------------------------
	// Import/host/public boundary (fail-closed)
	// -------------------------------------------------------------------

	test('the reader, contracts and handler stay free of host globals and DOM-library imports in source (import boundary)', () => {
		const root = new URL('../../src/handlers/callouts/', import.meta.url);
		for (const modulePath of ['evidence-contracts.ts', 'evidence-reader.ts', 'recover-handler.ts']) {
			const source = readFileSync(new URL(modulePath, root), 'utf8')
				// Scan code only; prose comments may mention host globals.
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');
			expect(source, modulePath).not.toMatch(/\bwindow\b/);
			expect(source, modulePath).not.toMatch(/\bdocument\s*\./);
			expect(source, modulePath).not.toMatch(/\blocation\s*\./);
			expect(source, modulePath).not.toMatch(/\bglobalThis\b/);
			expect(source, modulePath).not.toMatch(/from\s+'(jsdom|linkedom)/);
		}
	});

	test('the callout handler surface is not re-exported by the runtime public API', () => {
		for (const entry of [publicEntry, publicFullEntry]) {
			for (const key of Object.keys(entry)) {
				expect(key.toLowerCase()).not.toContain('callout');
			}
		}
	});
});
