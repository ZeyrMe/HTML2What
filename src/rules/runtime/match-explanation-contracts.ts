/**
 * RFC-4303 Story C — match explanation contracts.
 *
 * Pure, DOM-free, frozen plain-data contracts describing *why* the runtime
 * rule index produced its final candidate list: per-rule URL evidence, DOM
 * required/forbidden conditions, the versioned specificity score, and —
 * for suppressed rules — who suppressed them via `excludes`.
 *
 * Explanations are derived exclusively from (a) the URL-stage candidates
 * that entered evaluation and (b) the frozen `DomIndexValue` that came out.
 * They never reference DOM nodes, ports, the input arrays, or any other
 * non-frozen object, and they are safe to persist, serialize, or diff.
 *
 * Module constraints: pure and DOM-free; no `any`, no type-escape
 * assertions, no metaprogramming, no dynamic imports; all accepted values
 * are deeply frozen; nothing here throws.
 */

import type { UrlMatchEvidence } from './contracts';
import type { DomProbeReport, SpecificityScore } from './dom-probe-contracts';

// ---------------------------------------------------------------------------
// Per-rule explanation
// ---------------------------------------------------------------------------

/** Lifecycle of one input candidate inside the evaluation. */
export type ExplanationState =
	/** Survived DOM filtering, ranked, and not suppressed by `excludes`. */
	| 'accepted'
	/** Survived DOM filtering and ranking, but an accepted rule excluded it. */
	| 'excluded'
	/** Rejected before ranking: a required selector did not match, or a
	 * forbidden selector did match. */
	| 'dom-rejected';

/** One declared DOM condition with its observed and interpreted outcome. */
export interface ExplanationDomCondition {
	readonly kind: 'dom-required' | 'dom-forbidden';
	readonly selector: string;
	/** Observed document state: did the selector match (from the probe report). */
	readonly matched: boolean;
	/** Whether the condition was *satisfied*: required ∧ matched, or forbidden ∧ ¬matched. */
	readonly satisfied: boolean;
}

/**
 * Frozen explanation for one rule: what URL evidence admitted it, what DOM
 * conditions were checked, its specificity breakdown, and — when
 * suppressed — the id of the suppressing rule.
 */
export interface RuleMatchExplanation {
	readonly ruleId: string;
	readonly hash: string;
	readonly state: ExplanationState;
	readonly priority: number;
	readonly score: SpecificityScore;
	/** Sorted, deduplicated URL evidence (same order as ranked evidence). */
	readonly urlEvidence: readonly UrlMatchEvidence[];
	/** Declared DOM conditions in declaration order (required, then forbidden). */
	readonly domConditions: readonly ExplanationDomCondition[];
	/** Id of the accepted rule whose `excludes` suppressed this rule; `undefined` otherwise. */
	readonly excludedBy: string | undefined;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

/**
 * Frozen explanation report. `explanations` is deterministically ordered:
 * accepted candidates first (in final ranked order), then `excluded`
 * candidates (rule id ascending), then `dom-rejected` candidates (rule id
 * ascending). Identical inputs always produce an identical report.
 */
export interface MatchExplanationReport {
	readonly version: 1;
	/** Number of URL-stage candidates that entered evaluation. */
	readonly inputCandidateCount: number;
	/** Number of final (accepted) candidates. */
	readonly finalCandidateCount: number;
	/** Number of candidates suppressed via `excludes`. */
	readonly excludedCount: number;
	/** Number of candidates rejected by required/forbidden DOM conditions. */
	readonly domRejectedCount: number;
	readonly explanations: readonly RuleMatchExplanation[];
	/** The frozen probe report of the evaluation (shared, read-only). */
	readonly probe: DomProbeReport;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Why explanation construction was rejected. */
export type MatchExplanationReason =
	/** `candidates` is not an array or an entry is not a valid URL-stage candidate. */
	| 'invalid-candidates'
	/** `evaluation` is not a successful `DomIndexResult` value shape. */
	| 'invalid-evaluation'
	/** The evaluation cannot be reconstructed from its inputs (tampered or mismatched data). */
	| 'inconsistent-evaluation';

/** One frozen explanation error. */
export interface MatchExplanationError {
	readonly reason: MatchExplanationReason;
	/** Offending candidate index when known. */
	readonly index?: number;
}

/** Discriminated result; the explainer never throws. */
export type MatchExplanationResult =
	| { readonly ok: true; readonly value: MatchExplanationReport }
	| { readonly ok: false; readonly error: MatchExplanationError };
