/**
 * RFC-6201 — canonical media evidence reader.
 *
 * Reads one media candidate element through the RFC-4201 structural
 * `DomElement` port and returns typed media evidence (`MediaEvidence`):
 * verified `src`/`data-*` lazy attributes, `srcset` entries with
 * descriptors, `<picture><source>` variants, `<video>`/`<audio>`
 * posters/sources, and `<noscript>` fallback markup — each candidate is
 * resolved against the injected source effective URL port and screened by
 * the centralized URL security policy (RFC-3203).
 *
 * Canonical scope guards (mirroring the math and code family readers):
 * - Read-only: never mutates the tree, never calls adapter write
 *   operations, never observes live collections. No DOM, host global
 *   (including the `URL` constructor), or concrete DOM implementation is
 *   touched — relative-URL resolution happens through the injected
 *   {@link MediaUrlResolverPort}.
 * - Evidence-only: candidates carry verifiable provenance (element kind,
 *   verified attribute name, document order, descriptor). The reader
 *   never invents URLs and never depends on browser layout state; the
 *   deterministic trust ranking (`MEDIA_SOURCE_PRIORITY`) picks
 *   `primaryIndex`; choice/selection policy belongs to the recover
 *   handler and the downstream resource registry, not the reader.
 * - Fail-closed: non-element input, pathologically large subtrees, or
 *   candidate counts above budget return structured errors; user-shaped
 *   input never throws.
 * - `data:image/*` placeholders survive the URL policy (legacy semantics,
 *   `isDangerousUrl` with the inline-image exception); `javascript:`,
 *   `vbscript:`, `blob:`, `file:`, and non-image `data:` URLs are
 *   rejected and recorded in `rejected`, never surfaced as candidates.
 * - Runtime public API: nothing here is re-exported by the public
 *   entries (`src/node.ts` / `src/browser.ts`); the reader stays
 *   engine-internal (fail-closed public boundary).
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import {
	extractUrlScheme,
	isDangerousScheme,
	isDangerousUrl,
} from '../../profile/security/url-policy';
import type {
	MediaCandidate,
	MediaCandidateSource,
	MediaElementKind,
	MediaEvidence,
	MediaEvidenceErrorCode,
	MediaEvidenceResult,
	MediaRejectedUrl,
	MediaSrcsetDescriptor,
	MediaUrlRejectionReason,
	MediaUrlResolverPort,
	ReadMediaEvidenceOptions,
} from './evidence-contracts';
import { MEDIA_SOURCE_PRIORITY } from './evidence-contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/**
 * Maximum nodes visited while reading one candidate. Guards against
 * pathologically large media subtrees; exceeding it fails closed with
 * `'too-large'`.
 */
export const MAX_MEDIA_EVIDENCE_NODES = 5000;

/**
 * Maximum candidates retained from one read (across all sources).
 * Exceeding it fails closed: a partial list could silently drop the real
 * resource.
 */
export const MAX_MEDIA_CANDIDATES = 256;

/** Maximum srcset entries parsed from a single attribute. */
export const MAX_SRCSET_ENTRIES_PER_ATTRIBUTE = 32;

/** Maximum `<noscript>` text length scanned for fallback markup. */
export const MAX_NOSCRIPT_TEXT_LENGTH = 20_000;

/** Maximum retained raw URL length (defense in depth). */
const MAX_URL_LENGTH = 2048;

// ---------------------------------------------------------------------------
// Closed attribute tables (verified sources only)
// ---------------------------------------------------------------------------

/** Verified lazy/placeholder attributes on the media element itself. */
const VERIFIED_URL_ATTRIBUTES: ReadonlyArray<{
	readonly name: string;
	readonly source: MediaCandidateSource;
}> = [
	{ name: 'src', source: 'src' },
	{ name: 'data-src', source: 'data-src' },
	{ name: 'data-lazy-src', source: 'data-lazy-src' },
	{ name: 'data-original', source: 'data-original' },
	{ name: 'data-orig', source: 'data-orig' },
];

/** Verified srcset-valued attributes on the media element itself. */
const VERIFIED_SRCSET_ATTRIBUTES: ReadonlyArray<{
	readonly names: readonly string[];
	readonly source: MediaCandidateSource;
}> = [
	{ names: ['srcset', 'srcSet'], source: 'srcset' },
	{ names: ['data-srcset', 'dataSrcset'], source: 'data-srcset' },
];

/** Verified attributes on a `<source>` inside `<picture>`/`<video>`. */
const PICTURE_SOURCE_URL_ATTRIBUTES: ReadonlyArray<{
	readonly names: readonly string[];
	readonly source: MediaCandidateSource;
}> = [{ names: ['src'], source: 'picture-source-src' }];

const PICTURE_SOURCE_SRCSET_ATTRIBUTES: ReadonlyArray<{
	readonly names: readonly string[];
	readonly source: MediaCandidateSource;
}> = [
	{ names: ['srcset', 'srcSet'], source: 'picture-source-srcset' },
	{ names: ['data-srcset', 'dataSrcset'], source: 'picture-source-data-srcset' },
];

/** Elements the reader treats as media-shaped roots. */
const MEDIA_ROOT_TAGS: ReadonlySet<string> = new Set([
	'img',
	'picture',
	'source',
	'video',
	'audio',
	'iframe',
	'noscript',
]);


// ---------------------------------------------------------------------------
// Structural helpers (pure, budget-guarded)
// ---------------------------------------------------------------------------

function isElementNode(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

/** Structural type guard for the RFC-4201 element port; no casts needed. */
function isDomElementValue(value: unknown): value is DomElement {
	if (typeof value !== 'object' || value === null) return false;
	return (value as { readonly nodeKind?: unknown }).nodeKind === 'element';
}

function attr(element: DomElement, name: string): string | undefined {
	const value = element.attributes[name];
	return value === undefined || value === '' ? undefined : value;
}

/** First present attribute among aliases (lowercase and React camelCase). */
function attrAny(element: DomElement, names: readonly string[]): {
	readonly name: string;
	readonly value: string;
} | undefined {
	for (const name of names) {
		const value = attr(element, name);
		if (value !== undefined) return { name, value };
	}
	return undefined;
}

interface WalkState {
	budget: { visited: number };
	exceeded: boolean;
}

/** Depth-first element walk over a subtree, guarded by the visit budget. */
function walkElements(
	root: DomElement,
	state: WalkState,
	visit: (el: DomElement) => void,
): void {
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		state.budget.visited += 1;
		if (state.budget.visited > MAX_MEDIA_EVIDENCE_NODES) {
			state.exceeded = true;
			return;
		}
		visit(current);
		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) stack.push(child);
		}
	}
}

// ---------------------------------------------------------------------------
// URL policy application
// ---------------------------------------------------------------------------

interface UrlPolicyOutcome {
	readonly status: 'absolute' | 'resolved' | 'relative-unresolved';
	readonly resolvedUrl?: string;
}

/**
 * Apply the URL policy to one raw value. Returns `undefined` when the URL
 * is rejected (dangerous scheme / unusable); the caller records the
 * rejection. Inline `data:image/*` is accepted as an image-placeholder
 * exception; everything else dangerous is denied.
 */
/**
 * Fail-closed wrapper around the injected port: a throwing adapter degrades
 * to "unresolved" and never propagates into the reader.
 */
function safeResolve(
	port: MediaUrlResolverPort,
	rawUrl: string,
	baseUrl: string,
): string | undefined {
	try {
		return port.resolve(rawUrl, baseUrl);
	} catch {
		return undefined;
	}
}

function applyUrlPolicy(
	rawUrl: string,
	options: ReadMediaEvidenceOptions,
): UrlPolicyOutcome | undefined {
	const trimmed = rawUrl.trim();
	if (trimmed === '' || trimmed.length > MAX_URL_LENGTH) return undefined;
	if (isDangerousUrl(trimmed, true)) return undefined;

	const scheme = extractUrlScheme(trimmed);
	if (scheme !== undefined) {
		// http(s), mailto, and the allowed inline data:image form above are
		// already absolute; unknown-but-not-dangerous schemes stay absolute
		// verbatim and let the Profile boundary decide.
		return { status: 'absolute', resolvedUrl: trimmed };
	}
	if (trimmed.startsWith('//')) {
		// Scheme-relative: inherit the base scheme.
		const base = options.baseUrl;
		if (base !== undefined && options.resolveUrl !== undefined) {
			const resolved = safeResolve(options.resolveUrl, trimmed, base);
			if (resolved !== undefined) return { status: 'resolved', resolvedUrl: resolved };
		}
		return { status: 'relative-unresolved', resolvedUrl: undefined };
	}
	const base = options.baseUrl;
	if (base !== undefined && base !== '' && !isDangerousUrl(base, false)) {
		const resolved = options.resolveUrl !== undefined ? safeResolve(options.resolveUrl, trimmed, base) : undefined;
		if (resolved !== undefined) return { status: 'resolved', resolvedUrl: resolved };
	}
	return { status: 'relative-unresolved', resolvedUrl: undefined };
}

/** Rejection record for a raw URL that failed the policy. */
function rejectionFor(
	rawUrl: string,
	source: MediaCandidateSource,
	element: MediaElementKind,
): MediaRejectedUrl {
	const scheme = extractUrlScheme(rawUrl.trim());
	const reason: MediaUrlRejectionReason =
		scheme !== undefined && isDangerousScheme(scheme)
			? 'dangerous-scheme'
			: rawUrl.trim() === '' || rawUrl.trim().length > MAX_URL_LENGTH
				? 'not-a-url'
				: 'invalid-url';
	return Object.freeze({
		rawUrl,
		...(scheme !== undefined ? { scheme } : {}),
		reason,
		source,
		element,
	});
}

// ---------------------------------------------------------------------------
// srcset parsing
// ---------------------------------------------------------------------------

interface SrcsetEntry {
	readonly url: string;
	readonly descriptor?: MediaSrcsetDescriptor;
}

const SRCSET_TOKEN = /(\S+)(?:[ \t]+(\d+(?:\.\d+)?[wx]))?(?:,|$)/g;

/**
 * Parse a srcset attribute value into bounded entries. Comma-separated
 * `URL [descriptor]` pairs; entries without a usable URL token are
 * dropped, never guessed. Parsing stops at the per-attribute budget.
 */
export function parseSrcset(value: string): readonly SrcsetEntry[] {
	const entries: SrcsetEntry[] = [];
	SRCSET_TOKEN.lastIndex = 0;
	for (let match = SRCSET_TOKEN.exec(value); match !== null; match = SRCSET_TOKEN.exec(value)) {
		const url = match[1];
		const rawDescriptor = match[2];
		if (url === undefined || url === '') continue;
		let descriptor: MediaSrcsetDescriptor | undefined;
		if (rawDescriptor !== undefined) {
			const numeric = Number(rawDescriptor.slice(0, -1));
			if (Number.isFinite(numeric) && numeric > 0) {
				descriptor = rawDescriptor.endsWith('w')
					? Object.freeze({ width: numeric })
					: Object.freeze({ density: numeric });
			}
		}
		entries.push(descriptor === undefined ? { url } : { url, descriptor });
		if (entries.length >= MAX_SRCSET_ENTRIES_PER_ATTRIBUTE) break;
	}
	return entries;
}

// ---------------------------------------------------------------------------
// <noscript> fallback scanning (bounded string scan, no HTML parsing)
// ---------------------------------------------------------------------------

const NOSCRIPT_TAG = /<(img|source)\b([^>]*)>/gi;
const NOSCRIPT_ATTRIBUTE = /\b(src|srcset|data-src|data-srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/**
 * Scan `<noscript>` fallback text for `<img>`/`<source>` resource
 * attributes. Bounded by {@link MAX_NOSCRIPT_TEXT_LENGTH}; a plain string
 * scan, never an HTML parse (the reader is DOM-free and must not execute
 * or reconstruct markup).
 */
function scanNoscriptCandidates(
	text: string,
	record: (
		rawUrl: string,
		source: MediaCandidateSource,
		attributeName: string,
		descriptor?: MediaSrcsetDescriptor,
	) => void,
): void {
	if (text.length === 0) return;
	const bounded = text.slice(0, MAX_NOSCRIPT_TEXT_LENGTH);
	NOSCRIPT_TAG.lastIndex = 0;
	for (let tag = NOSCRIPT_TAG.exec(bounded); tag !== null; tag = NOSCRIPT_TAG.exec(bounded)) {
		const attrs = tag[2];
		if (attrs === undefined || attrs === '') continue;
		NOSCRIPT_ATTRIBUTE.lastIndex = 0;
		for (
			let attribute = NOSCRIPT_ATTRIBUTE.exec(attrs);
			attribute !== null;
			attribute = NOSCRIPT_ATTRIBUTE.exec(attrs)
		) {
			const name = attribute[1];
			const value =
				attribute[2] ?? attribute[3] ?? attribute[4];
			if (name === undefined || value === undefined || value === '') continue;
			const isSrcset = name === 'srcset' || name === 'data-srcset';
			const source: MediaCandidateSource =
				name === 'src' ? 'noscript-src'
				: name === 'srcset' ? 'noscript-srcset'
				: name === 'data-src' ? 'data-src'
				: 'data-srcset';
			if (isSrcset) {
				for (const entry of parseSrcset(value)) {
					record(entry.url, source, name, entry.descriptor);
				}
			} else {
				record(value, source, name);
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/** Cheap read-only screening: is this element media-shaped? */
export function looksLikeMediaElement(input: unknown): boolean {
	if (!isDomElementValue(input)) return false;
	return MEDIA_ROOT_TAGS.has(input.tagName);
}

interface CandidateSink {
	candidates: MediaCandidate[];
	rejected: MediaRejectedUrl[];
	order: number;
}

function recordCandidate(
	sink: CandidateSink,
	rawUrl: string,
	source: MediaCandidateSource,
	element: MediaElementKind,
	attributeName: string,
	options: ReadMediaEvidenceOptions,
	descriptor?: MediaSrcsetDescriptor,
): void {
	const outcome = applyUrlPolicy(rawUrl, options);
	if (outcome === undefined) {
		sink.rejected.push(rejectionFor(rawUrl, source, element));
		return;
	}
	sink.order += 1;
	const candidate: MediaCandidate = Object.freeze({
		rawUrl,
		...(outcome.resolvedUrl !== undefined ? { resolvedUrl: outcome.resolvedUrl } : {}),
		urlStatus: outcome.status,
		source,
		element,
		...(descriptor !== undefined ? { descriptor } : {}),
		provenance: Object.freeze({
			origin: 'dom',
			element,
			source,
			attributeName,
			order: sink.order,
		}),
	});
	sink.candidates.push(candidate);
}

function elementKindFor(tagName: string): MediaElementKind {
	switch (tagName) {
		case 'img':
		case 'source':
		case 'video':
		case 'audio':
		case 'iframe':
		case 'noscript':
			return tagName;
		default:
			return 'img';
	}
}

function readDirectAttributes(
	element: DomElement,
	sink: CandidateSink,
	options: ReadMediaEvidenceOptions,
): void {
	const kind = elementKindFor(element.tagName);
	// A video poster is a verified primary media URL. Keep it in the same
	// `src` trust class while preserving `poster` in provenance for exporters
	// and diagnostics.
	if (kind === 'video') {
		const poster = attr(element, 'poster');
		if (poster !== undefined) {
			recordCandidate(sink, poster, 'src', kind, 'poster', options);
		}
	}
	for (const { name, source } of VERIFIED_URL_ATTRIBUTES) {
		const value = attr(element, name);
		if (value !== undefined) {
			recordCandidate(sink, value, source, kind, name, options);
		}
	}
	for (const { names, source } of VERIFIED_SRCSET_ATTRIBUTES) {
		const found = attrAny(element, names);
		if (found === undefined) continue;
		for (const entry of parseSrcset(found.value)) {
			recordCandidate(sink, entry.url, source, kind, found.name, options, entry.descriptor);
		}
	}
}

/** Whether the element sits inside a `<noscript>` (bounded parent walk). */
function insideNoscript(element: DomElement): boolean {
	let current: DomElement | null = element.parent;
	let depth = 0;
	while (current !== null && depth < 16) {
		if (current.tagName === 'noscript') return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

function readDescendantMedia(
	root: DomElement,
	state: WalkState,
	sink: CandidateSink,
	options: ReadMediaEvidenceOptions,
): void {
	// One document-order walk collects descendant media elements, their
	// `<source>` children, and any `<noscript>` fallback in the subtree.
	walkElements(root, state, (el) => {
		if (el === root) return;
		if (el.tagName === 'source') {
			for (const { names, source } of PICTURE_SOURCE_URL_ATTRIBUTES) {
				const found = attrAny(el, names);
				if (found !== undefined) {
					recordCandidate(sink, found.value, source, 'source', found.name, options);
				}
			}
			for (const { names, source } of PICTURE_SOURCE_SRCSET_ATTRIBUTES) {
				const found = attrAny(el, names);
				if (found === undefined) continue;
				for (const entry of parseSrcset(found.value)) {
					recordCandidate(sink, entry.url, source, 'source', found.name, options, entry.descriptor);
				}
			}
			return;
		}
		if (el.tagName === 'noscript') {
			readNoscript(el, state, sink, options);
			return;
		}
		// Elements inside <noscript> are attributed by readNoscript with
		// noscript provenance; the outer walk must not double-record them.
		if (insideNoscript(el)) return;
		if (MEDIA_ROOT_TAGS.has(el.tagName)) {
			readDirectAttributes(el, sink, options);
		}
	});
}

function readNoscript(
	element: DomElement,
	state: WalkState,
	sink: CandidateSink,
	options: ReadMediaEvidenceOptions,
): void {
	// Parsed noscript content appears as child elements or as raw text;
	// both shapes are read without constructing any DOM.
	const record = (
		rawUrl: string,
		source: MediaCandidateSource,
		attributeName: string,
		descriptor?: MediaSrcsetDescriptor,
	): void => {
		recordCandidate(sink, rawUrl, source, 'noscript', attributeName, options, descriptor);
	};
	walkElements(element, state, (el) => {
		if (el === element) return;
		if (el.tagName === 'img') {
			for (const { name, source } of VERIFIED_URL_ATTRIBUTES) {
				const value = attr(el, name);
				if (value !== undefined) {
					recordCandidate(
						sink,
						value,
						source === 'src' ? 'noscript-src' : source,
						'noscript',
						name,
						options,
					);
				}
			}
			const srcset = attrAny(el, ['srcset', 'srcSet']);
			if (srcset !== undefined) {
				for (const entry of parseSrcset(srcset.value)) {
					record(entry.url, 'noscript-srcset', srcset.name, entry.descriptor);
				}
			}
			return;
		}
		if (el.tagName === 'source') {
			for (const { names, source } of PICTURE_SOURCE_URL_ATTRIBUTES) {
				const found = attrAny(el, names);
				if (found !== undefined) {
					recordCandidate(sink, found.value, 'noscript-src', 'noscript', found.name, options);
				}
			}
			for (const { names, source } of PICTURE_SOURCE_SRCSET_ATTRIBUTES) {
				const found = attrAny(el, names);
				if (found === undefined) continue;
				for (const entry of parseSrcset(found.value)) {
					recordCandidate(
						sink,
						entry.url,
						'noscript-srcset',
						'noscript',
						found.name,
						options,
						entry.descriptor,
					);
				}
			}
		}
	});
	scanNoscriptCandidates(element.textContent, record);
}

function failure(code: MediaEvidenceErrorCode, message: string): MediaEvidenceResult {
	return { ok: false, error: Object.freeze({ code, message }) };
}

function emptyEvidence(): MediaEvidence {
	return Object.freeze({
		isMedia: false,
		candidates: Object.freeze([]),
		primaryIndex: -1,
		rejected: Object.freeze([]),
		duplicateResolvedUrls: Object.freeze([]),
	});
}

/**
 * Read typed media evidence from one candidate element.
 *
 * Total and read-only: never throws, never mutates. Non-element input and
 * oversized subtrees fail closed with structured errors. A non-media
 * element yields `isMedia: false` with empty evidence, not an error.
 * Relative URLs resolve only through the injected port + base URL;
 * without them the candidate is reported as `relative-unresolved`.
 */
export function readMediaEvidence(
	input: unknown,
	options: ReadMediaEvidenceOptions = {},
): MediaEvidenceResult {
	if (!isDomElementValue(input)) {
		return failure('not-an-element', 'media evidence reader expects a structural DomElement');
	}
	const element = input;
	const state: WalkState = { budget: { visited: 0 }, exceeded: false };

	// Media-shaped when the element itself matches, or its subtree
	// contains a media element (wrappers around `<picture>`, lazy `<img>`).
	let isMedia = MEDIA_ROOT_TAGS.has(element.tagName);
	if (!isMedia) {
		walkElements(element, state, (el) => {
			if (!isMedia && MEDIA_ROOT_TAGS.has(el.tagName)) isMedia = true;
		});
	}
	if (state.exceeded) {
		return failure(
			'too-large',
			`media candidate subtree exceeds ${MAX_MEDIA_EVIDENCE_NODES} visited nodes`,
		);
	}
	if (!isMedia) return { ok: true, value: emptyEvidence() };

	const sink: CandidateSink = { candidates: [], rejected: [], order: 0 };

	readDirectAttributes(element, sink, options);
	// A <noscript> root is scanned directly (descendants below also work).
	if (element.tagName === 'noscript') {
		readNoscript(element, state, sink, options);
	}
	// Descendants: imgs inside <picture>, <source> elements, lazy wrappers
	// around media, and <noscript> fallbacks anywhere in the subtree.
	readDescendantMedia(element, state, sink, options);
	if (state.exceeded) {
		return failure(
			'too-large',
			`media candidate subtree exceeds ${MAX_MEDIA_EVIDENCE_NODES} visited nodes`,
		);
	}
	if (sink.candidates.length + sink.rejected.length > MAX_MEDIA_CANDIDATES) {
		return failure(
			'too-large',
			`media candidate element yields more than ${MAX_MEDIA_CANDIDATES} candidate URLs`,
		);
	}

	// Deterministic ordering: trust ranking first, document order breaks ties.
	const ordered = [...sink.candidates].sort(
		(a, b) =>
			MEDIA_SOURCE_PRIORITY[b.source] - MEDIA_SOURCE_PRIORITY[a.source] ||
			a.provenance.order - b.provenance.order,
	);

	const seen = new Set<string>();
	const duplicates = new Set<string>();
	for (const candidate of ordered) {
		if (candidate.resolvedUrl === undefined) continue;
		if (seen.has(candidate.resolvedUrl)) duplicates.add(candidate.resolvedUrl);
		else seen.add(candidate.resolvedUrl);
	}

	const evidence: MediaEvidence = Object.freeze({
		isMedia: true,
		candidates: Object.freeze(ordered),
		primaryIndex: ordered.length > 0 ? 0 : -1,
		rejected: Object.freeze([...sink.rejected]),
		duplicateResolvedUrls: Object.freeze([...duplicates]),
	});
	return { ok: true, value: evidence };
}
