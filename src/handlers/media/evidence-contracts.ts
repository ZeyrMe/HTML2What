/**
 * RFC-6201 — canonical media evidence contracts.
 *
 * Pure types and closed vocabularies for the canonical media evidence
 * reader (`evidence-reader.ts`). Under the RFC-6201 engine contract, the
 * reader turns one structural `DomElement`
 * candidate (RFC-4201 ABI port) into typed, engine-attributed media
 * candidates — a URL recovered from `src`, verified `data-*` lazy
 * attributes, `srcset` (with descriptors), `<picture>/<source>` variants,
 * or `<noscript>` fallback markup — each resolved against the source
 * effective URL and screened by the centralized URL security policy.
 *
 * Module constraints (mirroring `handlers/contracts.ts` and the math and
 * code families):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic, no HTML parsing here.
 * - Every value the reader emits is plain, deep-freezable data.
 * - Evidence-only: the reader records what the document verifiably says
 *   (attribute name, element kind, document order, descriptor); it never
 *   invents URLs, never guesses a "best" resource beyond the deterministic
 *   trust ranking, and never mutates anything.
 * - Provenance is recorded per candidate as plain data; converting it to
 *   `ProvenanceInput` entries for the store is a pure mapping exported
 *   alongside (the recover handler records it).
 */

import type { ProvenanceInput } from '../../diagnostics/provenance';

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of element kinds a media candidate may be recovered from.
 * `noscript` marks candidates scanned out of `<noscript>` fallback markup.
 */
export type MediaElementKind =
	| 'img'
	| 'source'
	| 'video'
	| 'audio'
	| 'iframe'
	| 'noscript';

/**
 * Closed set of verified attribute sources, ordered by trust. Only
 * attributes on this list are trusted to carry a media URL; arbitrary
 * `data-*` heuristic scraping is deliberately excluded (canonical
 * verified-attribute contract).
 *
 * - `'src'` / `'srcset'`: the element's own native attributes.
 * - `'data-src'` / `'data-srcset'` / `'data-lazy-src'` /
 *   `'data-original'` / `'data-orig'`: verified lazy-loading attributes
 *   (mirroring the normalize-stage image rules in
 *   `stages/normalize/images.ts`).
 * - `'picture-source-srcset'` / `'picture-source-data-srcset'` /
 *   `'picture-source-src'`: `<source>` inside a `<picture>`.
 * - `'noscript-src'` / `'noscript-srcset'`: `<noscript>` fallback markup.
 */
export type MediaCandidateSource =
	| 'src'
	| 'data-src'
	| 'data-lazy-src'
	| 'data-original'
	| 'data-orig'
	| 'srcset'
	| 'data-srcset'
	| 'picture-source-src'
	| 'picture-source-srcset'
	| 'picture-source-data-srcset'
	| 'noscript-src'
	| 'noscript-srcset';

/**
 * Trust ranking for candidate sources; higher wins. Ties keep document
 * order. Deterministic: independent of browser layout state (canonical
 * selection determinism).
 */
export const MEDIA_SOURCE_PRIORITY: Readonly<Record<MediaCandidateSource, number>> = {
	src: 100,
	'data-src': 95,
	'data-lazy-src': 90,
	'data-original': 85,
	'data-orig': 80,
	srcset: 75,
	'data-srcset': 70,
	'picture-source-src': 65,
	'picture-source-srcset': 60,
	'picture-source-data-srcset': 55,
	'noscript-src': 50,
	'noscript-srcset': 45,
};

/** Lifecycle of a candidate URL after the URL policy has been applied. */
export type MediaUrlStatus =
	| 'absolute'
	| 'resolved'
	| 'relative-unresolved';

/** Why a URL was rejected by the security policy (never enters candidates). */
export type MediaUrlRejectionReason =
	| 'dangerous-scheme'
	| 'invalid-url'
	| 'not-a-url';

/** One `srcset` descriptor attached to a srcset-derived candidate. */
export interface MediaSrcsetDescriptor {
	/** Width descriptor (`123w`), when present. */
	readonly width?: number;
	/** Pixel-density descriptor (`2x`), when present. */
	readonly density?: number;
}

// ---------------------------------------------------------------------------
// Evidence records
// ---------------------------------------------------------------------------

/**
 * Per-candidate provenance recorded by the reader: which verified
 * attribute on which element kind, in which document order. Plain data;
 * the mapping to store entries is {@link mediaCandidateProvenanceInput}.
 */
export interface MediaCandidateProvenance {
	/** Always `'dom'`: every candidate is DOM-observed evidence. */
	readonly origin: 'dom';
	readonly element: MediaElementKind;
	readonly source: MediaCandidateSource;
	/** Attribute name exactly as it appeared (e.g. `data-srcset`). */
	readonly attributeName: string;
	/** Document-order sequence among the candidates of one read. */
	readonly order: number;
}

/** One verified media URL candidate. */
export interface MediaCandidate {
	/** Raw value exactly as it appeared in the attribute. */
	readonly rawUrl: string;
	/** Absolute URL after base resolution; absent while unresolved. */
	readonly resolvedUrl?: string;
	readonly urlStatus: MediaUrlStatus;
	readonly source: MediaCandidateSource;
	readonly element: MediaElementKind;
	readonly descriptor?: MediaSrcsetDescriptor;
	readonly provenance: MediaCandidateProvenance;
}

/** One URL rejected by the security policy; recorded, never surfaced. */
export interface MediaRejectedUrl {
	readonly rawUrl: string;
	readonly reason: MediaUrlRejectionReason;
	/** Lowercased scheme, when one was observable. */
	readonly scheme?: string;
	readonly source: MediaCandidateSource;
	readonly element: MediaElementKind;
}

/**
 * Typed evidence about one media candidate element.
 *
 * - `isMedia` is `true` when the candidate is media-shaped (`img`,
 *   `picture`, `source`, `video`, `audio`, `iframe`) or any element
 *   containing one; otherwise evidence is empty, never an error.
 * - `candidates` is ordered by {@link MEDIA_SOURCE_PRIORITY} (document
 *   order breaks ties); `primaryIndex` points at the winner, `-1` when
 *   no acceptable candidate exists.
 * - `rejected` lists dangerous/invalid URLs encountered while reading.
 * - `duplicateResolvedUrls` lists resolved URLs observed more than once
 *   (dedupe is owned by the downstream resource registry; the reader only
 *   reports it, preserving the reader/registry ownership boundary).
 */
export interface MediaEvidence {
	readonly isMedia: boolean;
	readonly candidates: readonly MediaCandidate[];
	/** Index into `candidates`; `-1` when no acceptable candidate exists. */
	readonly primaryIndex: number;
	readonly rejected: readonly MediaRejectedUrl[];
	readonly duplicateResolvedUrls: readonly string[];
}

/** Closed set of reader error codes. Fail-closed: bad input never throws. */
export type MediaEvidenceErrorCode = 'not-an-element' | 'too-large';

/** Structured reader error. */
export interface MediaEvidenceError {
	readonly code: MediaEvidenceErrorCode;
	readonly message: string;
}

/** Discriminated reader result; check `ok` before reading `value`/`error`. */
export type MediaEvidenceResult =
	| { readonly ok: true; readonly value: MediaEvidence }
	| { readonly ok: false; readonly error: MediaEvidenceError };

// ---------------------------------------------------------------------------
// URL resolution port
// ---------------------------------------------------------------------------

/**
 * Injected URL resolution port (canonical media evidence contract):
 * turns a relative reference into
 * an absolute URL against the source effective URL. Kept as a port so the
 * reader stays free of host globals (no `URL` constructor, no
 * `document.baseURI`); the host injects an adapter built on the runtime's
 * URL implementation. Returning `undefined` marks the URL unresolvable —
 * the reader never throws and never guesses.
 */
export interface MediaUrlResolverPort {
	resolve(rawUrl: string, baseUrl: string): string | undefined;
}

/** Options for one media evidence read. */
export interface ReadMediaEvidenceOptions {
	/** Source effective URL the relative candidates resolve against. */
	readonly baseUrl?: string;
	/** Injected resolution port; absent means relatives stay unresolved. */
	readonly resolveUrl?: MediaUrlResolverPort;
}

// ---------------------------------------------------------------------------
// Provenance mapping (pure)
// ---------------------------------------------------------------------------

/**
 * Map one candidate to a store-ready {@link ProvenanceInput} entry
 * (source `dom`, stage `recover`). Pure: the caller (the recover
 * handler) owns recording into the provenance store.
 */
export function mediaCandidateProvenanceInput(
	candidate: MediaCandidate,
	handlerId: string,
): ProvenanceInput {
	return {
		source: 'dom',
		stage: 'recover',
		status: candidate.source === 'src' ? 'exact' : 'reconstructed',
		handlerId,
		evidence: [
			{
				kind: 'attribute',
				summary: `media ${candidate.element}[${candidate.provenance.attributeName}] #${candidate.provenance.order}`,
				truncated: false,
			},
		],
	};
}
