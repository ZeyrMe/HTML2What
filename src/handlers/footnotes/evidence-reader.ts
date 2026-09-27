/**
 * RFC-6201 — footnote reference evidence reader.
 *
 * Reads one working-subtree `DomElement` (RFC-4201 structural port) and
 * returns typed evidence about footnote reference markers inside it:
 * anchor (`<a href="#fn…">`), sup (`sup.footnote-reference`,
 * `sup#fnref:1`), inline (`span.footnote-link`, Substack/LESSWRONG/arXiv
 * markers) and sidenote (`label.footref`, Tufte-style containers) shapes.
 * It produces candidate ids, labels and a deterministic document order.
 *
 * Canonical reader contract guards:
 * - Read-only: no mutation, no adapter writes, no live collections (the
 *   port snapshots them), no concrete linkedom/JSDOM/browser types, no
 *   host globals. Pure over the snapshot, hence repeatable.
 * - Candidates and non-candidates are explicitly separated: numeric
 *   equation/theorem cross-references and plain numeric content are
 *   reported in `rejected` with a reason, never as references.
 * - Definitions are NOT moved, linked, or resolved — that is the recover
 *   handler's job. `candidateId` is a best-effort linkage key only.
 * - Nested markers are merged: when a `sup`/`span` wrapper is accepted,
 *   its descendant anchors are not reported separately.
 * - `pre`/`code` subtrees are protected and never scanned.
 * - Fail-closed: non-element input and pathologically large subtrees
 *   return structured errors; user-shaped input never throws.
 * - Engine-internal: not re-exported by `src/node.ts` (the public
 *   entries are `read` and `exportDocument`).
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import type {
	FootnoteEvidenceSource,
	FootnoteReferenceEvidence,
	FootnoteReferenceKind,
	FootnoteReferenceScanResult,
	RejectedFootnoteCandidate,
} from './evidence-contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/**
 * Maximum nodes visited while reading one subtree. Guards against
 * pathologically large documents; exceeding it fails closed with
 * `'too-large'` rather than scanning unboundedly.
 */
export const MAX_FOOTNOTE_EVIDENCE_NODES = 20_000;

/** Maximum retained marker label length (markers are short by nature). */
const MAX_LABEL_LENGTH = 64;

// ---------------------------------------------------------------------------
// Closed vocabularies (structural evidence only; visual classes are
// evidence, never semantics)
// ---------------------------------------------------------------------------

/**
 * Href fragments (lowercased) that name footnote targets. Generic `ref`
 * and `note` prefixes require a digit/separator boundary so opaque
 * prose anchors (`#thm-residue`, `#triangle-ineq`) never match.
 */
const FOOTNOTE_FRAGMENT_RE =
	/^(?:_?ftnt?|fn|footnotes?|cite_note|endnotes?|notes?|ref-?link|ref)(?=[-_:.]|\d|$)/;

/** Fragments naming equations/theorems/figures/sections — cross-references. */
const EQUATION_LIKE_FRAGMENT_RE =
	/(?:eq|equation|thm|theorem|lemma|corollar|prop|fig|figure|tab|table|sec|section|appendix|chap|chapter)/;

/** Own-`id` patterns that mark a footnote reference marker. */
const REF_ID_RE =
	/^(_?ftnref|_?ftnt_ref|fnref:?|fnr|footnoteref-|footnote-ref-|footnote-anchor-|ref-link)/i;

/**
 * Href fragments that name definition-side backlink targets — these mark
 * backlinks (`#fnref:1`, `#cite_ref-…`, `#_ftnrefN`, `#fnr.N`), not
 * references, unless independent reference evidence also exists.
 */
const BACKREF_FRAGMENT_RE = /^(_ftnref|fnref:?|fnr[\d._-]|ftnt_ref|footnoteref-|cite_ref)/;

/** Data attributes carrying a definition linkage key. First hit wins. */
const REF_DATA_ATTRS: readonly string[] = [
	'data-footnote-id',
	'data-footnote-ref',
	'data-xml-rid',
	'data-ref',
	'data-note-ref',
] as const;

/** Class tokens that identify a footnote reference marker on any element. */
const REF_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'footnote-reference',
	'footnote-ref',
	'footnoteref',
	'footnote-anchor',
	'footnote-link',
	'footnote-hovercard-target',
	'citation',
	'noteref',
	'ltx_note_mark',
]);

/** Class tokens identifying reference markers only on `sup` elements. */
const SUP_REF_CLASS_TOKENS: ReadonlySet<string> = new Set(['reference', 'footnote']);

/** Class tokens identifying sidenote markers/containers (Tufte, Org-Mode). */
const SIDENOTE_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'sidenote',
	'sidenote-container',
	'sidenote-number',
	'inline-footnote',
	'footnote-container',
	'footref',
]);

/**
 * Sidenote tokens that count as marker evidence. Pure body tokens
 * (`sidenote`, `sidenote-number` on `span`) wrap definition content and
 * are kinds, not evidence.
 */
const SIDENOTE_MARKER_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'sidenote-container',
	'inline-footnote',
	'footnote-container',
	'footref',
]);

/** Class/role markers that identify definition-side backlinks. */
const BACKLINK_CLASS_TOKENS: ReadonlySet<string> = new Set(['footnum', 'backlink', 'reversefootnote']);

/** Marker text: "1", "[1]", "(23)", "([1])", optional trailing period. */
const MARKER_RE = /^\[?\(?(\d{1,4})\)?\]?\.?$/;

/** Tag names whose subtrees are protected from footnote scanning. */
const PROTECTED_TAGS: ReadonlySet<string> = new Set(['pre', 'code', 'script', 'style']);

// ---------------------------------------------------------------------------
// Small structural helpers (pure)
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

function classTokens(element: DomElement): readonly string[] {
	const raw = attr(element, 'class');
	if (raw === undefined) return [];
	return raw.trim().split(/\s+/);
}

function hasClassToken(element: DomElement, tokens: ReadonlySet<string>): boolean {
	return classTokens(element).some(token => tokens.has(token));
}

/** Trimmed, whitespace-collapsed, length-capped marker text. */
function markerLabel(element: DomElement): string {
	const collapsed = element.textContent.replace(/\s+/g, ' ').trim();
	return collapsed.length > MAX_LABEL_LENGTH ? '' : collapsed;
}

/** Lowercased href fragment (text after the last `#`), if any. */
function hrefFragment(element: DomElement): string | undefined {
	const href = attr(element, 'href');
	if (href === undefined || !href.includes('#')) return undefined;
	const fragment = href.split('#').pop();
	if (fragment === undefined || fragment === '') return undefined;
	return fragment.toLowerCase();
}

/**
 * First descendant anchor fragment inside a wrapper marker (`sup` /
 * `span` families wrap their `<a href="#…">`). Bounded by the walk budget.
 */
function descendantAnchorFragment(root: DomElement, budget: { visited: number }): string | undefined {
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		if (current !== root) {
			const fragment = hrefFragment(current);
			if (fragment !== undefined) return fragment;
		}
		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) {
				budget.visited += 1;
				if (budget.visited > MAX_FOOTNOTE_EVIDENCE_NODES) return undefined;
				stack.push(child);
			}
		}
	}
	return undefined;
}

/** Strip known reference-id prefixes to derive a linkage key. */
function normalizeRefId(id: string): string {
	const normalized = id
		.replace(/^fnref:?/i, '')
		.replace(/^footnoteref-/i, '')
		.replace(/^footnote-ref-?/i, '')
		.replace(/^_?ftnref/i, '')
		.replace(/^_?ftnt_ref/i, '')
		.replace(/^fnr?/i, '')
		.toLowerCase();
	return normalized;
}

function referenceKind(element: DomElement): FootnoteReferenceKind {
	if (element.tagName === 'a') return 'anchor';
	if (element.tagName === 'sup') return 'sup';
	if (element.tagName === 'label' || hasClassToken(element, SIDENOTE_CLASS_TOKENS)) {
		return 'sidenote';
	}
	return 'inline';
}

function extractMarker(label: string): string | undefined {
	const match = MARKER_RE.exec(label);
	return match?.[1];
}

/** Label is footnote-marker-shaped (digits with optional wrappers). */
function isMarkerLabel(label: string): boolean {
	return label !== '' && MARKER_RE.test(label);
}

// ---------------------------------------------------------------------------
// Per-element evidence evaluation
// ---------------------------------------------------------------------------

interface EvidenceOutcome {
	readonly candidate: boolean;
	readonly sources: readonly FootnoteEvidenceSource[];
	readonly candidateId: string;
	readonly rejectReason?:
		| 'equation-like-fragment'
		| 'opaque-fragment'
		| 'backlink'
		| 'no-structural-evidence';
}

/**
 * Evaluate one element against the closed evidence vocabularies. Pure: it
 * reads only the element's attribute snapshot (and, for wrappers, one
 * bounded descendant-anchor search).
 */
function evaluateElement(element: DomElement, budget: { visited: number }): EvidenceOutcome {
	const sources: FootnoteEvidenceSource[] = [];
	let candidateId = '';

	// role evidence
	const role = attr(element, 'role');
	if (role === 'doc-noteref' || role === 'doc-biblioref') {
		sources.push('role');
	}

	// data-attribute evidence (linkage keys, noteref typing, sidenote label)
	for (const name of REF_DATA_ATTRS) {
		const value = attr(element, name);
		if (value !== undefined && candidateId === '') candidateId = value.toLowerCase();
		if (value !== undefined) sources.push('data-attr');
	}
	if (attr(element, 'data-type') === 'noteref') sources.push('data-attr');
	const htmlFor = attr(element, 'for');
	if (element.tagName === 'label' && htmlFor !== undefined) {
		sources.push('data-attr');
		if (candidateId === '') candidateId = htmlFor.toLowerCase();
	}

	// own-id evidence (linkage key applied only after data/fragment keys)
	const id = attr(element, 'id');
	const idIsRefId = id !== undefined && REF_ID_RE.test(id);
	if (idIsRefId) sources.push('id');

	// class evidence (marker classes only; sidenote body classes are kinds)
	if (hasClassToken(element, REF_CLASS_TOKENS)) sources.push('class');
	if (element.tagName === 'sup' && hasClassToken(element, SUP_REF_CLASS_TOKENS)) {
		sources.push('class');
	}
	if (hasClassToken(element, SIDENOTE_MARKER_CLASS_TOKENS)) sources.push('class');

	// href-fragment evidence: own href first; wrapped anchors only enrich
	// wrappers that already carry independent structural evidence, so plain
	// paragraphs containing numeric links are never mistaken for markers.
	let fragment: string | undefined;
	let fragmentTrusted = false;
	if (element.tagName === 'a' || attr(element, 'data-type') === 'noteref') {
		fragment = hrefFragment(element);
		// Typed noterefs (O'Reilly `chNN.html#chMMfnK`) may carry arbitrary
		// fragments — the typing, not the vocabulary, vouches for them.
		fragmentTrusted = attr(element, 'data-type') === 'noteref';
	} else if (sources.length > 0) {
		fragment = descendantAnchorFragment(element, budget);
	}
	if (fragment !== undefined && (fragmentTrusted || FOOTNOTE_FRAGMENT_RE.test(fragment))) {
		sources.push('href');
		if (candidateId === '') candidateId = fragment;
	}
	if (candidateId === '' && idIsRefId && id !== undefined) {
		candidateId = normalizeRefId(id);
	}

	const label = markerLabel(element);
	const kind = referenceKind(element);

	// Definition-side backlinks (`role="doc-backlink"`, `a.footnum`, or a
	// backlink-shaped fragment such as `#fnref:1` / `#cite_ref-…`) point from
	// definitions back to references. With independent reference evidence
	// they stay candidates; otherwise they are reported as backlinks, never
	// as references.
	const nonFragmentSources = sources.filter(source => source !== 'href');
	if (
		role === 'doc-backlink' ||
		hasClassToken(element, BACKLINK_CLASS_TOKENS) ||
		(fragment !== undefined && BACKREF_FRAGMENT_RE.test(fragment) && nonFragmentSources.length === 0)
	) {
		return { candidate: false, sources, candidateId, rejectReason: 'backlink' };
	}

	if (sources.length > 0) {
		return { candidate: true, sources, candidateId };
	}

	// No structural evidence. Footnote-shaped near misses are reported as
	// rejections so candidates and non-candidates stay distinguishable.
	if (kind === 'anchor') {
		if (fragment !== undefined && isMarkerLabel(label)) {
			return {
				candidate: false,
				sources,
				candidateId,
				rejectReason: EQUATION_LIKE_FRAGMENT_RE.test(fragment)
					? 'equation-like-fragment'
					: 'opaque-fragment',
			};
		}
	} else if (kind === 'sup' || kind === 'sidenote') {
		// Bare numeric <sup>1</sup> without any id/href/class/data signal:
		// plain numeric content must not be misreported (loose hr-separated
		// patterns become resolvable once the definition reader runs).
		if (isMarkerLabel(label)) {
			return {
				candidate: false,
				sources,
				candidateId,
				rejectReason: 'no-structural-evidence',
			};
		}
	}

	return { candidate: false, sources, candidateId };
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/**
 * Read footnote reference evidence from one subtree through the RFC-4201
 * port. Read-only and repeatable: two reads of the same snapshot produce
 * equal results. Accepted references carry a deterministic document order
 * (`order`, 1-based); footnote-shaped near misses (equation
 * cross-references, opaque anchors, bare numeric sups) are returned in
 * `rejected` with a reason. Definitions are never moved or resolved.
 */
export function readFootnoteReferences(input: unknown): FootnoteReferenceScanResult {
	if (!isDomElementValue(input)) {
		return {
			ok: false,
			error: { code: 'not-an-element', message: 'footnote reference reader expects a DomElement' },
		};
	}
	const root: DomElement = input;

	const references: FootnoteReferenceEvidence[] = [];
	const rejected: RejectedFootnoteCandidate[] = [];
	const budget = { visited: 0 };

	// Explicit pre-order document-order walk (stack with reversed push).
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		budget.visited += 1;
		if (budget.visited > MAX_FOOTNOTE_EVIDENCE_NODES) {
			return {
				ok: false,
				error: {
					code: 'too-large',
					message: `footnote reference reader exceeded ${MAX_FOOTNOTE_EVIDENCE_NODES} nodes`,
				},
			};
		}

		// Protected verbatim subtrees are never footnote sources.
		if (current !== root && PROTECTED_TAGS.has(current.tagName)) continue;

		const outcome = evaluateElement(current, budget);
		if (outcome.candidate) {
			const label = markerLabel(current);
			references.push({
				element: current,
				kind: referenceKind(current),
				candidateId: outcome.candidateId,
				label,
				marker: extractMarker(label),
				order: references.length + 1,
				evidence: outcome.sources,
			});
			// Nested markers (e.g. the anchor inside an accepted sup wrapper)
			// merge into the wrapper candidate; do not descend.
			continue;
		}
		if (outcome.rejectReason !== undefined) {
			rejected.push({
				element: current,
				kind: referenceKind(current),
				label: markerLabel(current),
				reason: outcome.rejectReason,
			});
		}

		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) stack.push(child);
		}
	}

	return { ok: true, value: { references, rejected } };
}
