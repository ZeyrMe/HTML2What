import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { DomAdapter, DomElement, DomNode, DomTextualNode, HandlerResult } from '../../src/handlers/contracts';
import {
	MEDIA_SOURCE_ATTR,
	MEDIA_SRC_ATTR,
	MEDIA_STATE_ATTR,
	mediaRecoverHandler,
	mediaResourceInputs,
	selectPrimaryMediaCandidate,
} from '../../src/handlers/media/recover-handler';
import { readMediaEvidence } from '../../src/handlers/media/evidence-reader';
import type { MediaCandidate } from '../../src/handlers/media/evidence-contracts';
import * as publicEntry from '../../src/node';
import * as publicBrowserEntry from '../../src/browser';

interface MutableElement {
	readonly nodeKind: 'element';
	readonly tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	readonly textContent: string;
}

function element(tagName: string, attributes: Record<string, string> = {}, ...children: DomNode[]): MutableElement {
	const result: MutableElement = {
		nodeKind: 'element', tagName, attributes, childNodes: [], parent: null,
		get textContent() { return this.childNodes.map(child => child.nodeKind === 'element' ? child.textContent : child.text).join(''); },
	};
	for (const child of children) append(result, child);
	return result;
}

function text(value: string): DomTextualNode { return { nodeKind: 'text', text: value }; }
function mutable(node: DomElement): MutableElement { return node as MutableElement; }

function detach(child: DomNode): void {
	if (child.nodeKind !== 'element' || child.parent === null) return;
	const parent = mutable(child.parent);
	parent.childNodes = parent.childNodes.filter(node => node !== child);
	mutable(child).parent = null;
}

function append(parent: MutableElement, child: DomNode): void {
	detach(child);
	parent.childNodes.push(child);
	if (child.nodeKind === 'element') mutable(child).parent = parent;
}

function adapter(): DomAdapter {
	return {
		createElement: tag => element(tag),
		createTextNode: text,
		appendChild(parent, child) { append(mutable(parent), child); return child; },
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
			target.childNodes = target.childNodes.filter(node => node !== child);
			if (child.nodeKind === 'element') mutable(child).parent = null;
			return child;
		},
		replaceChild(parent, next, previous) {
			const target = mutable(parent);
			const index = target.childNodes.indexOf(previous);
			detach(next);
			if (index >= 0) target.childNodes[index] = next;
			if (previous.nodeKind === 'element') mutable(previous).parent = null;
			if (next.nodeKind === 'element') mutable(next).parent = target;
			return previous;
		},
		setAttribute(target, name, value) { mutable(target).attributes[name] = value; },
		removeAttribute(target, name) { delete mutable(target).attributes[name]; },
	};
}

const context = (sourceUrl: string | null = 'https://example.test/posts/page') => ({ adapter: adapter(), params: {}, sourceUrl });

function run(node: MutableElement, sourceUrl: string | null = 'https://example.test/posts/page'): HandlerResult {
	return mediaRecoverHandler.run(node, context(sourceUrl));
}

function candidate(source: MediaCandidate['source'], url: string, order: number, descriptor?: MediaCandidate['descriptor']): MediaCandidate {
	return {
		rawUrl: url,
		resolvedUrl: url,
		urlStatus: 'absolute',
		source,
		element: 'img',
		...(descriptor === undefined ? {} : { descriptor }),
		provenance: { origin: 'dom', element: 'img', source, attributeName: source, order },
	};
}

describe('media.recover handler contract', () => {
	test('selects trusted src before a wider lower-trust srcset candidate', () => {
		const selected = selectPrimaryMediaCandidate([
			candidate('src', 'https://example.test/direct.jpg', 1),
			candidate('srcset', 'https://example.test/wide.jpg', 2, { width: 2400 }),
		]);
		expect(selected?.source).toBe('src');
	});

	test('recovers lazy image, consumes competing attributes, and is idempotent', () => {
		const image = element('img', { 'data-src': '/real.jpg', 'data-srcset': '/small.jpg 1x' });
		const first = run(image);
		expect(first).toMatchObject({ status: 'applied', changed: true, diagnostics: [] });
		expect(image.attributes).toMatchObject({ src: 'https://example.test/real.jpg', [MEDIA_STATE_ATTR]: 'recovered', [MEDIA_SRC_ATTR]: 'https://example.test/real.jpg', [MEDIA_SOURCE_ATTR]: 'data-src' });
		expect(image.attributes['data-src']).toBeUndefined();
		expect(image.attributes['data-srcset']).toBeUndefined();
		expect(mediaRecoverHandler.applies(image, context())).toBe(false);
		const before = { ...image.attributes };
		const second = mediaRecoverHandler.run(image, context());
		expect(second).toMatchObject({ status: 'skipped', changed: false });
		expect(image.attributes).toEqual(before);
	});

	test('collapses picture sources onto an existing img and removes duplicate noscript sibling', () => {
		const img = element('img', { alt: 'fallback' });
		const picture = element('picture', {}, element('source', { srcset: '/hero.jpg 2x' }), img);
		const sibling = element('noscript', {}, element('img', { src: '/hero.jpg' }));
		const parent = element('section', {}, picture, sibling);
		const result = run(picture);
		expect(result.status).toBe('applied');
		expect(img.attributes.src).toBe('https://example.test/hero.jpg');
		expect(picture.childNodes.filter(node => node.nodeKind === 'element' && node.tagName === 'source')).toHaveLength(0);
		expect(parent.childNodes).toEqual([picture]);
		expect(picture.attributes[MEDIA_STATE_ATTR]).toBe('recovered');
	});

	test('creates an img carrier when picture has only source variants', () => {
		const picture = element('picture', {}, element('source', { src: '/hero.avif' }));
		const result = run(picture);
		expect(result.status).toBe('applied');
		const img = picture.childNodes.find((node): node is DomElement => node.nodeKind === 'element' && node.tagName === 'img');
		expect(img?.attributes.src).toBe('https://example.test/hero.avif');
	});

	test('keeps placeholder-only media as fallback and leaves filter policy to later stages', () => {
		const image = element('img', { src: 'data:image/svg+xml,%3Csvg%3E', width: '1', height: '1' });
		const result = run(image);
		expect(result).toMatchObject({ status: 'applied', changed: true, diagnostics: [] });
		expect(image.attributes[MEDIA_STATE_ATTR]).toBe('fallback');
		expect(image.attributes.src).toContain('data:image/');
		expect(result.protectedElements?.[0]).toMatchObject({ element: image, reason: 'verbatim' });
	});

	test('fails closed without a base URL and does not classify small/tracking images', () => {
		const image = element('img', { 'data-src': '/relative.jpg', width: '1', height: '1' });
		const result = run(image, null);
		expect(result.status).toBe('applied');
		expect(image.attributes[MEDIA_STATE_ATTR]).toBe('fallback');
		expect(result.protectedElements?.[0]?.reason).toBe('verbatim');
		expect(result.diagnostics).toEqual([]);
	});

	test('maps only real resolved resources into the registry bridge and stays internal', () => {
		const evidence = readMediaEvidence({
			nodeKind: 'element', tagName: 'img', attributes: { src: '/hero.jpg', 'data-src': 'data:image/png;base64,x' }, childNodes: [], parent: null, textContent: '',
		}, { baseUrl: 'https://example.test/page', resolveUrl: { resolve: (raw, base) => new URL(raw, base).href } });
		if (!evidence.ok) throw new Error('expected evidence');
		expect(mediaResourceInputs(evidence.value, 'Hero')).toEqual([{ url: 'https://example.test/hero.jpg', alt: 'Hero', source: 'src' }]);
		expect(Object.hasOwn(publicEntry, 'mediaRecoverHandler')).toBe(false);
	});

	test('source boundary is fail-closed: only handler-contract, evidence and diagnostics/profile imports', () => {
		const source = readFileSync(join(__dirname, '../../src/handlers/media/recover-handler.ts'), 'utf8');
		const allowed = new Set([
			'../../diagnostics/catalog',
			'../../diagnostics/provenance',
			'../../profile/resources',
			'../contracts',
			'./evidence-reader',
			'./evidence-contracts',
		]);
		const imports = [...source.matchAll(/from '([^']+)';/g)].map(m => m[1]!);
		expect(imports.length).toBeGreaterThan(0);
		for (const specifier of imports) {
			expect(allowed.has(specifier)).toBe(true);
		}
		expect(source).not.toMatch(/from ['"][^'"]*(application|session|stages\/ports|exporter|extractor|Defuddle|compat|legacy)/);
		expect(source).not.toMatch(/\b(querySelector|querySelectorAll|closest|getElementById|innerHTML|outerHTML)\b/);
		expect(source).not.toMatch(/\b(document|window|globalThis|chrome)\s*\./);
		expect(source).not.toMatch(/export default/);
		expect(source).not.toMatch(/:\s*any\b|as any\b/);
	});

	test('stays engine-internal: no module symbol leaks into the public entries', () => {
		const symbols = [
			'MEDIA_STATE_ATTR', 'MEDIA_SRC_ATTR', 'MEDIA_SOURCE_ATTR',
			'mediaRecoverHandler', 'selectPrimaryMediaCandidate', 'mediaResourceInputs',
		];
		for (const symbol of symbols) {
			expect(Object.hasOwn(publicEntry, symbol)).toBe(false);
			expect(Object.hasOwn(publicBrowserEntry, symbol)).toBe(false);
		}
	});
});
