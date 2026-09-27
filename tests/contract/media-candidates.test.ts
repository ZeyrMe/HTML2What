/**
 * RFC-6201 — canonical media evidence reader contract tests.
 *
 * Covers: verified src/data-* attributes, srcset descriptors,
 * picture/source, noscript fallback (parsed elements and raw text),
 * relative URL resolution via the injected port + source effective URL,
 * dangerous-scheme rejection, dedup reporting, budgets (fail-closed),
 * read-only/repeatable reads, and engine-internal visibility (no runtime
 * public API surface).
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as publicEntry from '../../src/node';
import * as publicFullEntry from '../../src/browser';
import type { DomElement, DomNode, DomTextualNode } from '../../src/handlers/contracts';
import {
	MAX_MEDIA_CANDIDATES,
	parseSrcset,
	readMediaEvidence,
} from '../../src/handlers/media/evidence-reader';
import type {
	MediaCandidate,
	ReadMediaEvidenceOptions,
} from '../../src/handlers/media/evidence-contracts';
import { mediaCandidateProvenanceInput } from '../../src/handlers/media/evidence-contracts';
import { parseDocument } from '../helpers';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

const ROOT = __dirname.replace(/\/tests\/contract$/, '');
const FIXTURES = [
	'elements--image-dedup.html',
	'elements--lazy-image.html',
	'elements--lightbox-image-dedup.html',
	'elements--srcset-normalization.html',
	'elements--svg-placeholder-lazy-image.html',
	'issues--221-nextjs-noscript-images.html',
	'issues--227-noscript-lazy-images.html',
	'issues--286-generic-alt-image-dedup.html',
] as const;

// ---------------------------------------------------------------------------
// Structural snapshot helper (RFC-4201 port, mirrors code-evidence tests)
// ---------------------------------------------------------------------------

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

function mediaCandidate(document: Document): Element | null {
	return document.querySelector('img, picture, source, video, audio');
}

function readFixtureCandidate(name: string, options?: ReadMediaEvidenceOptions) {
	const document = parseDocument(readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8'));
	const candidate = mediaCandidate(document);
	if (!candidate) throw new Error(`${name}: no media candidate`);
	return { document, structural: snapshot(candidate) };
}

function readSynthetic(html: string, selector = 'img, picture, source, video, audio', options?: ReadMediaEvidenceOptions) {
	const document = parseLinkedomHTML(`<!doctype html><html><body>${html}</body></html>`);
	const candidate = document.querySelector(selector);
	if (!candidate) throw new Error(`selector '${selector}' did not match`);
	return readMediaEvidence(snapshot(candidate), options);
}

/** Test-only resolver port built on the host URL implementation. */
const urlResolver = {
	resolve(rawUrl: string, baseUrl: string): string | undefined {
		try {
			return new URL(rawUrl, baseUrl).href;
		} catch {
			return undefined;
		}
	},
};

const BASE = { baseUrl: 'https://example.com/posts/hello', resolveUrl: urlResolver };

// ---------------------------------------------------------------------------
// Fixtures: read-only, repeatable
// ---------------------------------------------------------------------------

describe('RFC-6201 canonical media evidence reader', () => {
	test('reads every media fixture without mutating the input DOM', () => {
		for (const name of FIXTURES) {
			const { document, structural } = readFixtureCandidate(name);
			const before = document.documentElement.outerHTML;
			const result = readMediaEvidence(structural, BASE);
			expect(result.ok, name).toBe(true);
			if (result.ok) expect(result.value.isMedia, name).toBe(true);
			expect(document.documentElement.outerHTML, name).toBe(before);
		}
	});

	test('repeated reads are identical (repeatable, no accumulation)', () => {
		const { structural } = readFixtureCandidate('elements--lazy-image.html');
		const first = readMediaEvidence(structural, BASE);
		const second = readMediaEvidence(structural, BASE);
		expect(second).toEqual(first);
	});

	// -----------------------------------------------------------------------
	// Verified attribute sources and ordering
	// -----------------------------------------------------------------------

	test('src ranks above lazy data-* attributes; provenance records the attribute', () => {
		const result = readSynthetic(
			'<img src="/real.jpg" data-src="/lazy.jpg" data-lazy-src="/lazy2.jpg">',
			'img',
			BASE,
		);
		expect(result).toMatchObject({ ok: true, value: { isMedia: true, primaryIndex: 0 } });
		if (!result.ok) return;
		const primary = result.value.candidates[0];
		expect(primary).toMatchObject({
			source: 'src',
			urlStatus: 'resolved',
			resolvedUrl: 'https://example.com/real.jpg',
			provenance: { origin: 'dom', element: 'img', attributeName: 'src', order: 1 },
		});
		const sources = result.value.candidates.map(c => c.source);
		expect(sources).toEqual(['src', 'data-src', 'data-lazy-src']);
	});

	test('lazy placeholder src is kept as evidence while data-src ranks as the lazy resource', () => {
		const result = readSynthetic(
			'<img data-src="/lazy.webp" src="data:image/svg+xml;base64,PHN2Zy8+" width="1" height="1">',
			'img',
			BASE,
		);
		if (!result.ok) throw new Error('expected ok');
		// `src` (the inline SVG placeholder) tops the deterministic trust
		// ranking; selection among candidates belongs to the recover handler
		// and resource registry, not the reader. Both are reported with
		// verified provenance.
		expect(result.value.candidates[0]).toMatchObject({ source: 'src', urlStatus: 'absolute' });
		expect(result.value.candidates).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'data-src', resolvedUrl: 'https://example.com/lazy.webp' }),
			]),
		);
	});

	test('srcset entries parse with width and density descriptors', () => {
		const entries = parseSrcset('a.jpg 1x, b.jpg 2x, c.jpg 640w');
		expect(entries.map(e => e.descriptor)).toEqual([{ density: 1 }, { density: 2 }, { width: 640 }]);
		expect(entries.map(e => e.url)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
	});

	test('srcset candidates carry descriptors and rank above picture/noscript sources', () => {
		const result = readSynthetic(
			'<picture><source srcset="large.jpg 2x" media="(min-width: 800px)"><img srcset="small.jpg 1x, tiny.jpg" src="tiny.jpg"></picture>',
			'picture',
			BASE,
		);
		if (!result.ok) throw new Error('expected ok');
		const sources = result.value.candidates.map(c => c.source);
		expect(sources[0]).toBe('src');
		expect(result.value.candidates).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'srcset', rawUrl: 'small.jpg', descriptor: { density: 1 }, element: 'img' }),
				expect.objectContaining({ source: 'picture-source-srcset', rawUrl: 'large.jpg', descriptor: { density: 2 }, element: 'source' }),
			]),
		);
	});

	test('picture without img recovers source candidates', () => {
		const result = readSynthetic('<picture><source src="hero.avif" type="image/avif"></picture>', 'picture', BASE);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates[0]).toMatchObject({
			source: 'picture-source-src',
			resolvedUrl: 'https://example.com/posts/hero.avif',
		});
	});

	test('video poster and source elements are read', () => {
		const result = readSynthetic(
			'<video poster="/poster.jpg"><source src="/clip.mp4" type="video/mp4"></video>',
			'video',
			BASE,
		);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates.map(c => c.provenance.attributeName)).toEqual(
			expect.arrayContaining(['poster', 'src']),
		);
		expect(result.value.candidates).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'picture-source-src', element: 'source', rawUrl: '/clip.mp4' }),
			]),
		);
	});

	// -----------------------------------------------------------------------
	// noscript
	// -----------------------------------------------------------------------

	test('noscript fallback images are recovered from parsed element children', () => {
		const document = parseLinkedomHTML(
			'<!doctype html><html><body><div><img src="data:image/svg+xml,%3Csvg%3E"><noscript><img src="/real.jpg"></noscript></div></body></html>',
		);
		const wrapper = document.querySelector('div');
		if (!wrapper) throw new Error('no wrapper');
		const result = readMediaEvidence(snapshot(wrapper), BASE);
		if (!result.ok) throw new Error('expected ok');
		const noscriptCandidate = result.value.candidates.find(c => c.element === 'noscript');
		expect(noscriptCandidate).toMatchObject({
			source: 'noscript-src',
			rawUrl: '/real.jpg',
			resolvedUrl: 'https://example.com/real.jpg',
		});
	});

	test('noscript raw text markup is scanned for src and srcset', () => {
		const document = parseLinkedomHTML(
			'<!doctype html><html><body><noscript>&lt;img src="/fallback.jpg" srcset="f2.jpg 2x"&gt;</noscript></body></html>',
		);
		const noscript = document.querySelector('noscript');
		if (!noscript) throw new Error('no noscript');
		const result = readMediaEvidence(snapshot(noscript), BASE);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ source: 'noscript-src', rawUrl: '/fallback.jpg' }),
				expect.objectContaining({ source: 'noscript-srcset', rawUrl: 'f2.jpg', descriptor: { density: 2 } }),
			]),
		);
	});

	// -----------------------------------------------------------------------
	// URL policy
	// -----------------------------------------------------------------------

	test('relative URLs resolve against the source effective URL', () => {
		const result = readSynthetic('<img src="img/pic.png">', 'img', BASE);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates[0]).toMatchObject({
			urlStatus: 'resolved',
			resolvedUrl: 'https://example.com/posts/img/pic.png',
		});
	});

	test('scheme-relative URLs inherit the base scheme', () => {
		const result = readSynthetic('<img src="//cdn.example.com/pic.png">', 'img', BASE);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates[0]).toMatchObject({
			urlStatus: 'resolved',
			resolvedUrl: 'https://cdn.example.com/pic.png',
		});
	});

	test('without a base URL, relatives are reported unresolved, never guessed', () => {
		const result = readSynthetic('<img src="pic.png">', 'img', {});
		if (!result.ok) throw new Error('expected ok');
		const candidate = result.value.candidates[0];
		if (!candidate) throw new Error('no candidate');
		expect(candidate.urlStatus).toBe('relative-unresolved');
		expect('resolvedUrl' in candidate).toBe(false);
	});

	test('dangerous schemes are rejected and recorded, never surfaced', () => {
		const result = readSynthetic(
			'<img src="javascript:alert(1)" data-src="blob:https://x/y" data-original="data:text/html,<script>" srcset="vbscript:x 1x, file:///etc/passwd 2x">',
			'img',
			BASE,
		);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates).toEqual([]);
		expect(result.value.primaryIndex).toBe(-1);
		const rejected = result.value.rejected.map(r => [r.reason, r.scheme]);
		expect(rejected).toContainEqual(['dangerous-scheme', 'javascript']);
		expect(rejected).toContainEqual(['dangerous-scheme', 'blob']);
		expect(rejected).toContainEqual(['dangerous-scheme', 'data']);
		expect(rejected).toContainEqual(['dangerous-scheme', 'vbscript']);
		expect(rejected).toContainEqual(['dangerous-scheme', 'file']);
	});

	test('scheme evasion (embedded newline) cannot smuggle javascript: past the policy', () => {
		const result = readSynthetic('<img src="java\nscript:alert(1)">', 'img', BASE);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates).toEqual([]);
		expect(result.value.rejected[0]).toMatchObject({ reason: 'dangerous-scheme', scheme: 'javascript' });
	});

	test('data:image/* placeholders are accepted; other data: URLs are not', () => {
		const ok = readSynthetic('<img src="data:image/png;base64,iVBOR">', 'img', BASE);
		const bad = readSynthetic('<img src="data:text/html,x">', 'img', BASE);
		if (!ok.ok || !bad.ok) throw new Error('expected ok');
		expect(ok.value.candidates[0]).toMatchObject({ urlStatus: 'absolute' });
		expect(bad.value.candidates).toEqual([]);
		expect(bad.value.rejected[0]).toMatchObject({ reason: 'dangerous-scheme', scheme: 'data' });
	});

	// -----------------------------------------------------------------------
	// Dedup reporting
	// -----------------------------------------------------------------------

	test('duplicate resolved URLs are reported for the resource registry', () => {
		const result = readSynthetic(
			'<img src="/same.jpg" data-original="/same.jpg">',
			'img',
			BASE,
		);
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.duplicateResolvedUrls).toEqual(['https://example.com/same.jpg']);
	});

	// -----------------------------------------------------------------------
	// Provenance mapping
	// -----------------------------------------------------------------------

	test('candidates map to dom/recover provenance inputs', () => {
		const result = readSynthetic('<img src="/a.jpg">', 'img', BASE);
		if (!result.ok) throw new Error('expected ok');
		const candidate: MediaCandidate | undefined = result.value.candidates[0];
		if (!candidate) throw new Error('no candidate');
		const input = mediaCandidateProvenanceInput(candidate, 'media-recover');
		expect(input).toMatchObject({
			source: 'dom',
			stage: 'recover',
			status: 'exact',
			handlerId: 'media-recover',
		});
	});

	// -----------------------------------------------------------------------
	// Fail-closed budgets and shapes
	// -------------------------------------------------------------------

	test('non-element input fails closed with a structured error', () => {
		expect(readMediaEvidence(null)).toMatchObject({ ok: false, error: { code: 'not-an-element' } });
		expect(readMediaEvidence({ nodeKind: 'text', text: 'x' })).toMatchObject({
			ok: false,
			error: { code: 'not-an-element' },
		});
	});

	test('non-media elements report absence, not an error', () => {
		const result = readSynthetic('<p>just text</p>', 'p', BASE);
		expect(result).toMatchObject({
			ok: true,
			value: { isMedia: false, candidates: [], primaryIndex: -1 },
		});
	});

	test('candidate count above budget fails closed', () => {
		const sources = Array.from({ length: MAX_MEDIA_CANDIDATES + 1 }, (_, i) => `<source src="u${i}.jpg">`).join('');
		const result = readSynthetic(`<picture>${sources}</picture>`, 'picture', BASE);
		expect(result).toMatchObject({
			ok: false,
			error: { code: 'too-large', message: expect.stringContaining('candidate') },
		});
	});

	test('pathologically large subtrees fail closed', () => {
		// Wide subtree: deep chains overflow the test adapter's recursive
		// snapshot before the reader runs; width exercises the reader budget.
		const siblings = Array.from({ length: 6000 }, () => '<i>x</i>').join('');
		const html = `<div>${siblings}<img src="/a.jpg"></div>`;
		const result = readSynthetic(html, 'div', BASE);
		expect(result).toMatchObject({ ok: false, error: { code: 'too-large' } });
	});

	// ---------------------------------------------------------------------
	// Import/host/public boundary (fail-closed)
	// -------------------------------------------------------------------

	test('the reader and contracts stay free of host globals in source (import boundary)', () => {
		for (const modulePath of [
			'evidence-reader.ts',
			'evidence-contracts.ts',
		]) {
			const source = readFileSync(`${ROOT}/src/handlers/media/${modulePath}`, 'utf8')
				// Scan code only; prose comments may mention host globals.
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');
			expect(source, modulePath).not.toMatch(/\bnew\s+URL\s*\(/);
			expect(source, modulePath).not.toMatch(/\bwindow\b/);
			expect(source, modulePath).not.toMatch(/\bdocument\s*\./);
			expect(source, modulePath).not.toMatch(/\blocation\s*\./);
			expect(source, modulePath).not.toMatch(/\bglobalThis\b/);
		}
	});

	test('a malicious resolver port cannot smuggle results: failing closed means no candidates', () => {
		const throwingResolver = {
			resolve(): string | undefined {
				throw new Error('host resolver failure');
			},
		};
		const result = readSynthetic('<img src="pic.png">', 'img', { baseUrl: 'https://example.com/a/', resolveUrl: throwingResolver });
		expect(result).toMatchObject({ ok: true, value: { isMedia: true } });
		if (!result.ok) throw new Error('expected ok');
		expect(result.value.candidates[0]).toMatchObject({ urlStatus: 'relative-unresolved' });
		expect('resolvedUrl' in (result.value.candidates[0] ?? {})).toBe(false);
	});

	test('the reader is not re-exported by the runtime public API', () => {
		for (const entry of [publicEntry, publicFullEntry]) {
			for (const key of Object.keys(entry)) {
				expect(key.toLowerCase()).not.toContain('mediaevidence');
				expect(key.toLowerCase()).not.toContain('readmedia');
				expect(key.toLowerCase()).not.toContain('parsesrcset');
				expect(key.toLowerCase()).not.toContain('mediaurlresolver');
			}
		}
	});
});
