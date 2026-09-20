/**
 * RFC-4303 Story C — rule-index performance gate contracts.
 *
 * Pure, DOM-free contracts for a *reproducible* performance gate over the
 * runtime rule index. The gate is based entirely on structured counts
 * (candidates in/out, declared selector checks vs. unique DOM queries,
 * total rule count) — never on wall-clock time — so a report is bit-for-bit
 * reproducible for the same inputs, on any machine, in any test framework.
 *
 * The central claim the gate can prove: aggregated DOM probing issues one
 * query per *distinct* selector (`uniqueDomQueries`), while the naive
 * baseline issues one query per *declared* selector per candidate
 * (`declaredSelectorChecks`); the ratio between them, together with
 * `queriesPerRule`, demonstrates that selector cost does not degrade into
 * a per-rule full-tree scan as the rule count grows.
 *
 * Module constraints: pure and DOM-free; no `any`, no type-escape
 * assertions, no metaprogramming, no dynamic imports; accepted results are
 * deeply frozen plain data; nothing here throws.
 */

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/**
 * Frozen structured counters for one evaluation. All ratios are rounded to
 * 4 decimal places so reports are stable across float environments.
 */
export interface RuleIndexPerformanceMetrics {
	readonly version: 1;
	/** Total rules in the compiled set the candidates came from (≥ input candidates). */
	readonly totalRules: number;
	/** URL-stage candidates that entered DOM evaluation. */
	readonly inputCandidates: number;
	/** Final accepted candidates after DOM filtering, ranking, and excludes. */
	readonly finalCandidates: number;
	/** Sum of declared required+forbidden selectors across input candidates (naive query baseline). */
	readonly declaredSelectorChecks: number;
	/** Distinct selectors actually queried (from the probe report). */
	readonly uniqueDomQueries: number;
	/** finalCandidates / inputCandidates (1 when input is 0); lower is a stronger funnel. */
	readonly candidateReductionRatio: number;
	/** uniqueDomQueries / declaredSelectorChecks (1 when declared is 0); ≤ 1 proves dedup. */
	readonly queryReductionRatio: number;
	/** uniqueDomQueries / totalRules (0 when totalRules is 0); ≤ average declared selectors per rule holds under aggregation. */
	readonly queriesPerRule: number;
}

/** Why metric construction was rejected. */
export type PerformanceMetricsReason = 'invalid-evaluation' | 'invalid-candidates' | 'invalid-counts';

/** Discriminated metrics result; construction never throws. */
export type PerformanceMetricsResult =
	| { readonly ok: true; readonly value: RuleIndexPerformanceMetrics }
	| { readonly ok: false; readonly error: { readonly reason: PerformanceMetricsReason } };

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

/**
 * Configurable gate limits. Every field is optional; only configured
 * checks contribute to pass/fail. The structural invariant
 * `uniqueDomQueries ≤ declaredSelectorChecks` is always checked and cannot
 * be disabled.
 */
export interface RuleIndexPerformanceThresholds {
	/** Upper bound on distinct DOM queries per evaluation. */
	readonly maxUniqueDomQueries?: number;
	/** Upper bound on uniqueDomQueries / totalRules. */
	readonly maxQueriesPerRule?: number;
	/** Upper bound on finalCandidates / inputCandidates. */
	readonly maxCandidateReductionRatio?: number;
	/** Upper bound on finalCandidates. */
	readonly maxFinalCandidates?: number;
	/** Lower bound on uniqueDomQueries / declaredSelectorChecks (dedup strength; ≤ 1 always holds). */
	readonly minQueryReductionRatio?: number;
}

/** Why the thresholds were rejected. */
export type PerformanceThresholdReason = 'invalid-thresholds';

/** Discriminated thresholds result; validation never throws. */
export type PerformanceThresholdResult =
	| { readonly ok: true; readonly value: RuleIndexPerformanceThresholds }
	| { readonly ok: false; readonly error: { readonly reason: PerformanceThresholdReason } };

// ---------------------------------------------------------------------------
// Gate report
// ---------------------------------------------------------------------------

/** Identifier of one gate check; stable across releases. */
export type PerformanceCheckId =
	/** Structural: uniqueDomQueries ≤ declaredSelectorChecks (always on). */
	'query-dedup-invariant'
	| 'max-unique-dom-queries'
	| 'max-queries-per-rule'
	| 'max-candidate-reduction-ratio'
	| 'max-final-candidates'
	| 'min-query-reduction-ratio';

/** Comparison direction of one check. */
export type PerformanceComparison = 'at-most' | 'at-least';

/** One frozen check outcome: metric value vs. configured limit. */
export interface RuleIndexPerformanceCheck {
	readonly id: PerformanceCheckId;
	readonly pass: boolean;
	readonly comparison: PerformanceComparison;
	/** Observed metric value. */
	readonly actual: number;
	/** Configured limit (`undefined` never occurs — unconfigured checks are omitted). */
	readonly limit: number;
}

/**
 * Frozen gate report: metrics plus every evaluated check. `pass` is true
 * iff every listed check passes. Deterministic: same metrics and
 * thresholds produce the identical frozen report.
 */
export interface RuleIndexPerformanceReport {
	readonly version: 1;
	readonly pass: boolean;
	readonly metrics: RuleIndexPerformanceMetrics;
	/** Evaluated checks in a fixed canonical order. */
	readonly checks: readonly RuleIndexPerformanceCheck[];
	/** Ids of failed checks, in canonical order; empty when pass. */
	readonly failures: readonly PerformanceCheckId[];
}

/** Discriminated gate result; evaluation never throws. */
export type PerformanceGateResult =
	| { readonly ok: true; readonly value: RuleIndexPerformanceReport }
	| { readonly ok: false; readonly error: { readonly reason: 'invalid-metrics' | 'invalid-thresholds' } };
