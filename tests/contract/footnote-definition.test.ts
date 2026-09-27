import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext,
} from '../../src/handlers/contracts';
import {
	FOOTNOTE_ID_ATTR,
	FOOTNOTE_KIND_ATTR,
	FOOTNOTE_SCAN_ATTR,
	FOOTNOTE_STATE_ATTR,
	footnoteRecoverHandler,
} from '../../src/handlers/footnotes/recover-handler';
import { readFootnoteDefinitions } from '../../src/handlers/footnotes/definition-reader';
import { recoverFootnoteFamily } from '../../src/stages/recover/footnotes';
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
	textContent: string;
}

function snapshot(node: unknown, parent: MutableElement | null = null): DomNode {
	const source = node as StructuralNode;
	if (source.nodeType !== 1) {
		const nodeKind: DomTextualNode['nodeKind'] = source.nodeType === 8
			? 'comment'
			: source.nodeType === 4
				? 'cdata-section'
				: 'text';
		return { nodeKind, text: String(source.textContent ?? '') };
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

function port(html: string, selector = 'body'): DomElement {
	const document = parseDocument(`<!doctype html><html><body>${html}</body></html>`);
	const element = document.querySelector(selector);
	if (!element) throw new Error(`selector '${selector}' did not match`);
	return snapshot(element) as DomElement;
}

function mutable(element: DomElement): MutableElement {
	return element as MutableElement;
}

function createAdapter(): DomAdapter {
	return {
		createElement: tagName => ({
			nodeKind: 'element',
			tagName,
			attributes: {},
			childNodes: [],
			parent: null,
			textContent: '',
		}),
		createTextNode: text => ({ nodeKind: 'text', text }),
		appendChild: (parent, child) => {
			const target = mutable(parent);
			target.childNodes = [...target.childNodes, child];
			if (child.nodeKind === 'element') mutable(child).parent = target;
			return child;
		},
		insertBefore: (parent, child, reference) => {
			const target = mutable(parent);
			const index = reference === null ? target.childNodes.length : target.childNodes.indexOf(reference);
			const insertion = index < 0 ? target.childNodes.length : index;
			target.childNodes = [
				...target.childNodes.slice(0, insertion),
				child,
				...target.childNodes.slice(insertion),
			];
			if (child.nodeKind === 'element') mutable(child).parent = target;
			return child;
		},
		removeChild: (parent, child) => {
			const target = mutable(parent);
			target.childNodes = target.childNodes.filter(candidate => candidate !== child);
			if (child.nodeKind === 'element') mutable(child).parent = null;
			return child;
		},
		replaceChild: (parent, next, previous) => {
			const target = mutable(parent);
			const index = target.childNodes.indexOf(previous);
			if (index >= 0) {
				target.childNodes = target.childNodes.map((child, childIndex) =>
					childIndex === index ? next : child,
				);
				if (next.nodeKind === 'element') mutable(next).parent = target;
				if (previous.nodeKind === 'element') mutable(previous).parent = null;
			}
			return previous;
		},
		setAttribute: (element, name, value) => {
			mutable(element).attributes[name] = value;
		},
		removeAttribute: (element, name) => {
			delete mutable(element).attributes[name];
		},
	};
}

function context(adapter: DomAdapter): HandlerContext {
	return { adapter, params: {}, sourceUrl: null };
}

function descendants(root: DomElement): DomElement[] {
	const result: DomElement[] = [];
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		if (current !== root) result.push(current);
		for (let index = current.childNodes.length - 1; index >= 0; index -= 1) {
			const child = current.childNodes[index];
			if (child?.nodeKind === 'element') stack.push(child);
		}
	}
	return result;
}

function find(root: DomElement, predicate: (element: DomElement) => boolean): DomElement | undefined {
	return descendants(root).find(predicate);
}

describe(`RFC-6201 footnote definition and recover contract (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('reads list roots and external hidden definitions without mutating the port', () => {
		const root = port(
			'<main><p>Claim</p><section class="footnotes"><ol class="footnotes"><li id="fn:1">First note.</li></ol></section><div id="fn-2" hidden>Hidden note.</div></main>',
		);
		const before = JSON.stringify(root, (key, value: unknown) => key === 'parent' ? undefined : value);
		const first = readFootnoteDefinitions(root);
		const second = readFootnoteDefinitions(root);
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value.definitions.map(definition => ({
			kind: definition.kind,
			rawId: definition.rawId,
			definitionKey: definition.definitionKey,
			hidden: definition.hidden,
		}))).toEqual([
			{ kind: 'list-item', rawId: 'fn:1', definitionKey: '1', hidden: false },
			{ kind: 'hidden', rawId: 'fn-2', definitionKey: '2', hidden: true },
		]);
		expect(first.value.roots.map(rootEvidence => rootEvidence.kind)).toEqual(['section', 'list']);
		expect(second.value.definitions.map(definition => ({
			kind: definition.kind,
			rawId: definition.rawId,
			definitionKey: definition.definitionKey,
			hidden: definition.hidden,
			backlinks: definition.backlinks.length,
		}))).toEqual(first.value.definitions.map(definition => ({
			kind: definition.kind,
			rawId: definition.rawId,
			definitionKey: definition.definitionKey,
			hidden: definition.hidden,
			backlinks: definition.backlinks.length,
		})));
		expect(second.value.roots.map(rootEvidence => ({ kind: rootEvidence.kind, order: rootEvidence.order }))).toEqual(
			first.value.roots.map(rootEvidence => ({ kind: rootEvidence.kind, order: rootEvidence.order })),
		);
		expect(JSON.stringify(root, (key, value: unknown) => key === 'parent' ? undefined : value)).toBe(before);
	});

	test('links references, protects definitions, removes backlink glyphs, and is idempotent', () => {
		const root = port(
			'<main><p>Claim <sup class="footnote-reference" id="fnref1"><a href="#fn:1">1</a></sup></p><section class="footnotes"><ol class="footnotes"><li id="fn:1">First note <a class="footnote-backlink" href="#fnref1">↩</a></li></ol></section></main>',
		);
		const adapter = createAdapter();
		const first = footnoteRecoverHandler.run(root, context(adapter));
		expect(first.status).toBe('applied');
		expect(first.diagnostics).toEqual([]);
		expect(first.protectedElements?.length).toBeGreaterThanOrEqual(2);

		const reference = find(root, element => element.tagName === 'sup');
		const definition = find(root, element => element.attributes.id === 'fn:1');
		expect(reference?.attributes[FOOTNOTE_STATE_ATTR]).toBe('ref');
		expect(reference?.attributes[FOOTNOTE_ID_ATTR]).toBe('fn-1');
		expect(definition?.attributes[FOOTNOTE_STATE_ATTR]).toBe('definition');
		expect(definition?.attributes[FOOTNOTE_ID_ATTR]).toBe('fn-1');
		expect(definition?.attributes[FOOTNOTE_KIND_ATTR]).toBe('list-item');
		expect(definition?.childNodes.some(child => child.nodeKind === 'element' && child.tagName === 'a')).toBe(false);
		expect(root.attributes[FOOTNOTE_SCAN_ATTR]).toBe('done');

		const second = footnoteRecoverHandler.run(root, context(adapter));
		expect(second).toEqual({ changed: false, status: 'skipped', diagnostics: [], provenance: [] });
	});

	test('reports missing and duplicate definitions without overriding the first definition', () => {
		const root = port(
			'<main><p>A <a href="#fn:1">1</a> B <a href="#fn:9">9</a></p><div class="footnotes"><ol class="footnotes"><li id="fn:1">First</li><li id="fn:1">Duplicate</li></ol></div></main>',
		);
		const result = footnoteRecoverHandler.run(root, context(createAdapter()));
		expect(result.status).toBe('applied');
		expect(result.diagnostics).toEqual([
			{ code: 'NORMALIZE_FOOTNOTE_DANGLING', details: { refId: 'fn-2' } },
			{ code: 'NORMALIZE_FOOTNOTE_DUPLICATE', details: { footnoteId: '1' } },
		]);
		const definitions = descendants(root).filter(element => element.attributes.id === 'fn:1');
		expect(definitions).toHaveLength(2);
		expect(definitions[0]?.attributes[FOOTNOTE_STATE_ATTR]).toBe('definition');
		expect(definitions[1]?.attributes[FOOTNOTE_STATE_ATTR]).toBe('duplicate-definition');
	});

	test('applies to a generic footnote href without requiring a visual class', () => {
		const root = port('<main><p>See <a href="#fn:1">1</a></p></main>');
		const anchor = find(root, element => element.tagName === 'a');
		expect(anchor).toBeDefined();
		if (!anchor) return;
		expect(footnoteRecoverHandler.applies(anchor, context(createAdapter()))).toBe(true);
	});

	test('pairs a sidenote label with its body and preserves non-footnote anchors', () => {
		const root = port(
			'<main><p>Text <label class="footref" for="sn-1">1</label> <a href="#eq-1">equation</a><span class="sidenote"><sup>1</sup> Side note body.</span></p></main>',
		);
		const result = footnoteRecoverHandler.run(root, context(createAdapter()));
		expect(result.status).toBe('applied');
		const label = find(root, element => element.tagName === 'label');
		const sidenote = find(root, element => element.tagName === 'span' && element.attributes.class === 'sidenote');
		expect(label?.attributes[FOOTNOTE_STATE_ATTR]).toBe('ref');
		expect(label?.attributes[FOOTNOTE_ID_ATTR]).toBe('fn-1');
		expect(sidenote?.attributes[FOOTNOTE_STATE_ATTR]).toBe('definition');
		expect(sidenote?.attributes[FOOTNOTE_ID_ATTR]).toBe('fn-1');
		expect(find(root, element => element.tagName === 'a')?.attributes[FOOTNOTE_STATE_ATTR]).toBeUndefined();
	});

	test('recover family scan covers one content root so references link to external definitions', () => {
		const document = parseDocument(
			'<main><p>Claim <sup class="footnote-reference" id="fnref1"><a href="#fn:1">1</a></sup></p><section class="footnotes"><ol class="footnotes"><li id="fn:1">First note.</li></ol></section></main>',
		);
		const root = document.querySelector('main');
		if (!root) throw new Error('main missing');
		const stats = recoverFootnoteFamily(root, document);
		const reference = root.querySelector('sup');
		const definition = root.querySelector('li');
		expect(stats.processedCount).toBe(1);
		expect(reference?.getAttribute(FOOTNOTE_STATE_ATTR)).toBe('ref');
		expect(reference?.getAttribute(FOOTNOTE_ID_ATTR)).toBe('fn-1');
		expect(definition?.getAttribute(FOOTNOTE_STATE_ATTR)).toBe('definition');
		expect(definition?.getAttribute(FOOTNOTE_ID_ATTR)).toBe('fn-1');
	});
});

describe('RFC-6201 footnote handler module boundaries (fail-closed)', () => {
	const handlerModules = [
		'evidence-contracts.ts',
		'evidence-reader.ts',
		'definition-contracts.ts',
		'definition-reader.ts',
		'recover-handler.ts',
	] as const;

	const readModule = (name: (typeof handlerModules)[number]): string =>
		readFileSync(join(__dirname, '../../src/handlers/footnotes', name), 'utf-8');

	test('no DOM library imports and no host globals in the footnote handlers', () => {
		for (const name of handlerModules) {
			const source = readModule(name);
			expect(source, name).not.toContain("from 'linkedom'");
			expect(source, name).not.toContain("from 'jsdom'");
			expect(source, name).not.toMatch(/\bwindow\b/);
			expect(source, name).not.toMatch(/\bglobalThis\b/);
			expect(source, name).not.toMatch(/\bprocess\.env\b/);
			expect(source, name).not.toMatch(/\bchrome\b/);
		}
	});

	test('no legacy migration / compatibility surface in the footnote handlers', () => {
		for (const name of handlerModules) {
			const source = readModule(name);
			expect(source, name).not.toMatch(/migration|migrated\s+verbatim|compat\b/i);
			expect(source, name).not.toContain('Defuddle.parse');
			expect(source, name).not.toMatch(/family\s+switch/i);
		}
	});

	test('footnote handlers stay off the public entry point', () => {
		const publicEntry = readFileSync(join(__dirname, '../../src/node.ts'), 'utf-8');
		expect(publicEntry).not.toMatch(/handlers\/footnotes/);
		const publicDir = readFileSync(join(__dirname, '../../src/hard-fork', 'export.ts'), 'utf-8');
		expect(publicDir).not.toMatch(/handlers\/footnotes/);
	});
});
