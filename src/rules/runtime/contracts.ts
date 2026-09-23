/**
 * RFC-4303 Story A — runtime URL candidate index contracts.
 *
 * Pure, DOM-free data contracts for the URL-stage rule index: the parsed
 * URL query, match evidence (why a rule became a candidate), the stable
 * candidate shape, and the never-throwing result types shared by
 * `parse-url.ts` and `url-index.ts`.
 *
 * Scope (Story A only):
 * - Index over exact host, host-suffix (`*.domain`) patterns, and path
 *   prefixes; queries return deterministically sorted candidates with
 *   explainable evidence.
 * - DOM probes, the versioned specificity formula, excludes/override
 *   application, match explanations beyond URL evidence, caching and
 *   performance gates are Story B/C and deliberately absent.
 *
 * Module constraints:
 * - Pure and DOM-free: type/data imports only, no host globals (no `URL`
 *   constructor), no concrete linkedom/JSDOM classes, no network.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports.
 * - All accepted results are deeply frozen plain data; nothing here throws.
 */

import type { RuleDefinition } from '../schema/contracts';

// ---------------------------------------------------------------------------
// URL query
// ---------------------------------------------------------------------------

/**
 * Structured URL projection the index consumes: normalized lowercase host
 * and absolute path. Produced by `parseUrlQuery` (pure string strategy) or
 * supplied directly by a caller that already owns a parsed URL. Never
 * constructed from the network or the DOM here.
 */
export interface UrlQuery {
	/** Lowercase host, no scheme, no userinfo, no port, no brackets. */
	readonly host: string;
	/** Absolute path starting with `/`; defaults to `/`. No query/fragment. */
	readonly path: string;
}

/** Why a URL string was rejected by the pure parser. */
export type UrlParseReason =
	| 'not-a-string'
	| 'empty'
	| 'control-character'
	| 'no-scheme'
	| 'invalid-scheme'
	| 'missing-host'
	| 'invalid-host'
	| 'invalid-port';

/** One frozen URL parse error. */
export interface UrlParseError {
	readonly reason: UrlParseReason;
}

/** Discriminated parse result; the parser never throws. */
export type UrlParseResult =
	| { readonly ok: true; readonly value: UrlQuery }
	| { readonly ok: false; readonly error: UrlParseError };

// ---------------------------------------------------------------------------
// Match evidence
// ---------------------------------------------------------------------------

/** Closed set of URL-stage evidence kinds. */
export type UrlEvidenceKind =
	/** Rule declares no URL axis (dom-only) — always a URL candidate. */
	| 'url-any'
	/** Rule declared this exact hostname and the query host equals it. */
	| 'hostname-exact'
	/** Rule declared `*.base` and the query host is `base` or a subdomain. */
	| 'hostname-suffix'
	/** Rule declared this path prefix and the query path matches on a segment boundary. */
	| 'path-prefix';

/** Why one rule is a candidate: one frozen evidence entry per matched condition. */
export interface UrlMatchEvidence {
	readonly kind: UrlEvidenceKind;
	/** The rule-side value that matched (hostname, base domain, or path prefix); `''` for `url-any`. */
	readonly value: string;
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/**
 * One URL-stage candidate: the rule that survived host/path narrowing plus
 * the evidence that admitted it. Rules surviving on several hostnames
 * appear once with merged, deduplicated evidence. Order inside `candidates`
 * is deterministic: priority (descending, default 0), then rule id in
 * code-unit order — independent of the order rules were supplied in.
 */
export interface UrlRuleCandidate {
	readonly rule: RuleDefinition;
	/** Per-rule content hash from the compile unit (`''` when built from raw rules). */
	readonly hash: string;
	/** Declared priority; `0` when absent. Not a specificity score (Story B). */
	readonly priority: number;
	/** Sorted, deduplicated, frozen evidence entries. */
	readonly evidence: readonly UrlMatchEvidence[];
}

// ---------------------------------------------------------------------------
// Index build errors
// ---------------------------------------------------------------------------

/** Why index construction was rejected. */
export type UrlIndexReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'invalid-id'
	| 'invalid-match'
	| 'invalid-hostname-pattern'
	| 'invalid-path-prefix'
	| 'invalid-selector'
	| 'invalid-handler-reference'
	| 'invalid-priority'
	| 'invalid-excludes'
	| 'function-value'
	| 'duplicate-id'
	| 'abi-mismatch'
	| 'invalid-unit';

/** One frozen index-build error. */
export interface UrlIndexError {
	readonly reason: UrlIndexReason;
	/** Rule position when known. */
	readonly index?: number;
	/** Rule id when known. */
	readonly id?: string;
	/** Offending field path when known. */
	readonly field?: string;
}

/** Discriminated build result; the builder never throws. */
export type UrlIndexBuildResult =
	| { readonly ok: true; readonly value: UrlRuleIndex }
	| { readonly ok: false; readonly error: UrlIndexError };

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

/**
 * Frozen URL candidate index. `query` is pure: same input → same frozen
 * result, never touches the DOM, never throws, never mutates the index.
 */
export interface UrlRuleIndex {
	/** Number of rules admitted into the index. */
	readonly size: number;
	/** Return deterministically ordered candidates for one URL query. */
	readonly query: (query: UrlQuery) => readonly UrlRuleCandidate[];
}
