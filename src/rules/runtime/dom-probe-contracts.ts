/**
 * RFC-4303 Story B — DOM probe port contracts.
 *
 * Pure, DOM-free data contracts for the DOM stage of the runtime rule
 * index. A narrow structural port (`DomProbePort`) is the *only* way the
 * rule runtime may observe the document: linkedom, JSDOM, happy-dom, and
 * browser documents all satisfy it without binding this module to any
 * concrete DOM implementation, and adapters inject it from outside.
 *
 * Scope (Story B only):
 * - Aggregated selector checks with per-selector query deduplication and
 *   recorded evidence (matched / match count / which method answered).
 * - The versioned specificity formula and stable ordering.
 * - Candidate filtering by explicit priority and declared `excludes`
 *   (applied as ordered suppression, not a Story C conflict graph).
 * - Match explanations for humans, caching, and performance gates are
 *   Story C and deliberately absent.
 *
 * Module constraints:
 * - Pure and DOM-free: type/data imports only, no host globals, no
 *   concrete linkedom/JSDOM/browser classes, no network.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports.
 * - All accepted results are deeply frozen plain data; nothing here throws.
 */

import type { UrlMatchEvidence, UrlRuleCandidate } from './contracts';

// ---------------------------------------------------------------------------
// DOM probe port (injected adapter surface)
// ---------------------------------------------------------------------------

/**
 * Opaque structural node shape returned by the probe port. Only the
 * presence (non-`null`) of a node is ever interpreted; no node APIs are
 * called here.
 */
export interface DomProbeNode {
	readonly nodeType: number;
}

/**
 * The narrow DOM observation port (RFC-4303). Implementations are injected
 * by DOM adapters; this module never constructs, imports, or instanceof-
 * checks a concrete DOM implementation.
 *
 * Contract for implementors:
 * - `querySelector(selector)` returns the first matching node or `null`.
 * - `querySelectorAll(selector)` (optional) returns all matching nodes; the
 *   aggregator prefers it for richer evidence, falling back to
 *   `querySelector`.
 * - Both must be plain functions; returning functions, throwing on a
 *   validated selector, or returning non-node shapes is treated as a
 *   hostile port and rejected with a structured error (never a throw).
 */
export interface DomProbePort {
	readonly querySelector: (selector: string) => DomProbeNode | null;
	readonly querySelectorAll?: (selector: string) => readonly DomProbeNode[];
}

// ---------------------------------------------------------------------------
// Probe evidence
// ---------------------------------------------------------------------------

/** How one selector check was answered by the port. */
export type DomProbeMethod = 'querySelectorAll' | 'querySelector';

/**
 * Frozen evidence for one unique selector check, shared by every rule that
 * references the selector (queries are deduplicated across all candidates:
 * each distinct selector is asked of the port exactly once per evaluation).
 */
export interface DomProbeEvidence {
	/** The selector string that was checked. */
	readonly selector: string;
	/** Whether at least one node matched. */
	readonly matched: boolean;
	/** Match count when answered via `querySelectorAll`; else `undefined`. */
	readonly matchCount: number | undefined;
	/** Which port method answered the (deduplicated) query. */
	readonly method: DomProbeMethod;
}

/**
 * Why one rule survived (or carried) the DOM stage: one frozen entry per
 * declared DOM condition. `matched` reflects the observed document state,
 * not the pass/fail verdict.
 */
export interface DomMatchEvidence {
	/** Declared condition kind. */
	readonly kind: 'dom-required' | 'dom-forbidden';
	/** The declared selector. */
	readonly selector: string;
	/** Whether the selector matched the document. */
	readonly matched: boolean;
}

/** Frozen probe report: every unique query issued, in first-asked order. */
export interface DomProbeReport {
	/** Deduplicated selector evidence, in first-query order. */
	readonly queries: readonly DomProbeEvidence[];
	/** Total number of port queries issued (equals deduplicated selector count). */
	readonly totalQueries: number;
	/** Number of distinct selectors shared by more than one rule (dedup savings). */
	readonly sharedSelectors: number;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Why a DOM-stage evaluation was rejected. */
export type DomIndexReason =
	| 'invalid-port'
	| 'port-not-object'
	| 'port-method-missing'
	| 'port-threw'
	| 'port-returned-invalid-node'
	| 'invalid-candidates'
	| 'invalid-selector';

/** One frozen DOM-stage error. */
export interface DomIndexError {
	readonly reason: DomIndexReason;
	/** Offending selector when known. */
	readonly selector?: string;
	/** Offending candidate index when known. */
	readonly index?: number;
}

// ---------------------------------------------------------------------------
// Ranked candidates
// ---------------------------------------------------------------------------

/**
 * Versioned specificity breakdown (see `specificity.ts` for the formula).
 * `version` pins the scoring semantics so persisted scores stay comparable
 * across engine releases.
 */
export interface SpecificityScore {
	readonly version: 1;
	/** URL-precision component (most precise matched URL evidence). */
	readonly url: number;
	/** DOM-evidence component (matched required selectors). */
	readonly dom: number;
	/** Explicit priority component (`priority * PRIORITY_UNIT`). */
	readonly priority: number;
	/** Sum of all components. */
	readonly total: number;
}

/** Combined URL + DOM evidence attached to a ranked candidate. */
export type RuleEvidence = UrlMatchEvidence | DomMatchEvidence;

/**
 * One DOM-stage survivor: rule, merged URL+DOM evidence, and the frozen
 * versioned specificity score that ordered it.
 */
export interface RankedRuleCandidate {
	readonly rule: UrlRuleCandidate['rule'];
	readonly hash: string;
	readonly priority: number;
	readonly score: SpecificityScore;
	/** Sorted, deduplicated evidence entries. */
	readonly evidence: readonly RuleEvidence[];
}

/** Frozen success payload of `evaluateRuleCandidates`. */
export interface DomIndexValue {
	/** Surviving candidates in specificity order (stable). */
	readonly candidates: readonly RankedRuleCandidate[];
	/** Every deduplicated port query that was issued. */
	readonly probe: DomProbeReport;
	/** Rule ids dropped because an earlier (higher-ranked) accepted rule excludes them. */
	readonly excludedBy: Readonly<Record<string, string>>;
}

/** Discriminated evaluation result; the evaluator never throws. */
export type DomIndexResult =
	| { readonly ok: true; readonly value: DomIndexValue }
	| { readonly ok: false; readonly error: DomIndexError };
