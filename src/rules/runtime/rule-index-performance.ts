/**
 * RFC-4303 Story C — rule-index performance gate implementation.
 *
 * Builds structured, reproducible performance metrics from one
 * `evaluateRuleCandidates` run (plus the URL-stage candidates and total
 * rule count) and evaluates them against configurable thresholds. No
 * wall-clock measurement, no test-framework binding, no DOM access: the
 * same inputs always produce the identical frozen report.
 *
 * Why this proves the RFC-4303 performance claim:
 * - `declaredSelectorChecks` is what a naive per-rule implementation would
 *   query (one query per declared selector per candidate);
 * - `uniqueDomQueries` is what aggregation actually queried (one per
 *   distinct selector, taken from the frozen probe report);
 * - the always-on `query-dedup-invariant` check (unique ≤ declared) and
 *   the configurable `maxQueriesPerRule` bound demonstrate that query
 *   cost grows with *distinct selectors*, not with rule count, so the
 *   runtime never degrades into a per-rule full-tree scan.
 *
 * Total and never-throwing; no `any`, no type-escape assertions, no
 * metaprogramming, no dynamic imports.
 */

import { createRuleDefinition } from '../schema/validate';
import type {
	PerformanceCheckId,
	PerformanceGateResult,
	PerformanceMetricsResult,
	PerformanceThresholdResult,
	RuleIndexPerformanceThresholds,
	RuleIndexPerformanceCheck,
	RuleIndexPerformanceMetrics,
	RuleIndexPerformanceReport
} from './rule-index-performance-contracts';

// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

function ratio(numerator: number, denominator: number): number {
	if (denominator <= 0) return numerator === 0 ? 0 : 1;
	return Math.round((numerator / denominator) * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// Metrics construction
// ---------------------------------------------------------------------------

/** Narrow the frozen evaluation payload to the counters the gate needs. */
function acceptEvaluation(value: unknown):
	| { readonly ok: true; readonly value: { readonly finalCandidates: number; readonly uniqueDomQueries: number } }
	| { readonly ok: false } {
	const record = asRecord(value);
	if (record === undefined) return { ok: false };
	const candidates: unknown = record['candidates'];
	const probe = asRecord(record['probe']);
	const queries: unknown = probe === undefined ? undefined : probe['queries'];
	if (!Array.isArray(candidates) || !Array.isArray(queries)) return { ok: false };
	return {
		ok: true,
		value: Object.freeze({
			finalCandidates: candidates.length,
			uniqueDomQueries: queries.length
		})
	};
}

/**
 * Build the frozen metrics for one evaluation.
 *
 * `input.evaluation` is the `value` of a successful `DomIndexResult` (or
 * the result object itself), `input.candidates` the URL-stage candidate
 * array that entered evaluation, and `input.totalRuleCount` (optional) the
 * size of the compiled rule set — defaulting to the candidate count when
 * omitted. Never throws.
 */
export function buildRuleIndexPerformanceMetrics(input: {
	readonly evaluation: unknown;
	readonly candidates: unknown;
	readonly totalRuleCount?: unknown;
}): PerformanceMetricsResult {
	const record = asRecord(input);
	if (record === undefined) return { ok: false, error: Object.freeze({ reason: 'invalid-counts' }) };

	const rawEvaluation: unknown = record['evaluation'];
	const evaluationRecord = asRecord(rawEvaluation);
	const evaluationPayload =
		evaluationRecord !== undefined && evaluationRecord['ok'] === true
			? asRecord(evaluationRecord['value'])
			: evaluationRecord;
	const evaluation = acceptEvaluation(evaluationPayload);
	if (!evaluation.ok) return { ok: false, error: Object.freeze({ reason: 'invalid-evaluation' }) };

	const candidates: unknown = record['candidates'];
	if (!Array.isArray(candidates)) return { ok: false, error: Object.freeze({ reason: 'invalid-candidates' }) };

	let declaredSelectorChecks = 0;
	for (let i = 0; i < candidates.length; i++) {
		const candidate = asRecord(candidates[i]);
		const ruleResult = createRuleDefinition(candidate === undefined ? undefined : candidate['rule']);
		if (!ruleResult.ok) {
			return { ok: false, error: Object.freeze({ reason: 'invalid-candidates' }) };
		}
		const dom = ruleResult.value.match.dom;
		if (dom !== undefined) {
			declaredSelectorChecks +=
				(dom.requiredSelectors !== undefined ? dom.requiredSelectors.length : 0) +
				(dom.forbiddenSelectors !== undefined ? dom.forbiddenSelectors.length : 0);
		}
	}

	const rawTotal: unknown = record['totalRuleCount'];
	let totalRules: number;
	if (rawTotal === undefined) {
		totalRules = candidates.length;
	} else if (typeof rawTotal === 'number' && Number.isInteger(rawTotal) && rawTotal >= 0) {
		totalRules = rawTotal;
	} else {
		return { ok: false, error: Object.freeze({ reason: 'invalid-counts' }) };
	}
	// Self-consistency: the compiled rule set can never be smaller than the
	// URL-stage candidate array it produced.
	if (totalRules < candidates.length) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-counts' }) };
	}

	const { finalCandidates, uniqueDomQueries } = evaluation.value;
	const metrics: RuleIndexPerformanceMetrics = Object.freeze({
		version: 1 as const,
		totalRules,
		inputCandidates: candidates.length,
		finalCandidates,
		declaredSelectorChecks,
		uniqueDomQueries,
		candidateReductionRatio: ratio(finalCandidates, candidates.length),
		queryReductionRatio: ratio(uniqueDomQueries, declaredSelectorChecks),
		queriesPerRule: ratio(uniqueDomQueries, totalRules)
	});
	return { ok: true, value: metrics };
}

// ---------------------------------------------------------------------------
// Threshold validation
// ---------------------------------------------------------------------------

const THRESHOLD_FIELDS: readonly (keyof RuleIndexPerformanceThresholds)[] = [
	'maxUniqueDomQueries',
	'maxQueriesPerRule',
	'maxCandidateReductionRatio',
	'maxFinalCandidates',
	'minQueryReductionRatio'
];

/** Validate user-supplied thresholds (all optional, finite, sensible). */
export function validatePerformanceThresholds(thresholds: unknown): PerformanceThresholdResult {
	if (thresholds === undefined) return { ok: true, value: Object.freeze({}) };
	const record = asRecord(thresholds);
	if (record === undefined) return { ok: false, error: Object.freeze({ reason: 'invalid-thresholds' }) };
	const accepted: Partial<Record<keyof RuleIndexPerformanceThresholds, number>> = {};
	for (const key of THRESHOLD_FIELDS) {
		const raw: unknown = record[key];
		if (raw === undefined) continue;
		if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
			return { ok: false, error: Object.freeze({ reason: 'invalid-thresholds' }) };
		}
		accepted[key] = raw;
	}
	for (const key of Object.keys(record)) {
		if (!THRESHOLD_FIELDS.some((known) => known === key)) {
			return { ok: false, error: Object.freeze({ reason: 'invalid-thresholds' }) };
		}
	}
	return { ok: true, value: Object.freeze(accepted) };
}

// ---------------------------------------------------------------------------
// Gate evaluation
// ---------------------------------------------------------------------------

/**
 * Evaluate the gate: apply the (optional) thresholds to frozen metrics and
 * return a frozen pass/fail report with per-check reasons. The structural
 * `query-dedup-invariant` check is always evaluated. Never throws.
 */
export function evaluateRuleIndexPerformanceGate(
	metrics: unknown,
	thresholds?: unknown
): PerformanceGateResult {
	const record = asRecord(metrics);
	if (record === undefined) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-metrics' }) };
	}
	const numberFields = [
		'totalRules',
		'inputCandidates',
		'finalCandidates',
		'declaredSelectorChecks',
		'uniqueDomQueries',
		'candidateReductionRatio',
		'queryReductionRatio',
		'queriesPerRule'
	] as const;
	const values: Partial<Record<(typeof numberFields)[number], number>> = {};
	if (record['version'] !== 1) {
		return { ok: false, error: Object.freeze({ reason: 'invalid-metrics' }) };
	}
	for (const field of numberFields) {
		const raw: unknown = record[field];
		if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
			return { ok: false, error: Object.freeze({ reason: 'invalid-metrics' }) };
		}
		values[field] = raw;
	}
	const thresholdResult = validatePerformanceThresholds(thresholds);
	if (!thresholdResult.ok) return { ok: false, error: thresholdResult.error };
	const limits = thresholdResult.value;

	const metricsView: RuleIndexPerformanceMetrics = Object.freeze({
		version: 1,
		totalRules: values['totalRules'] ?? 0,
		inputCandidates: values['inputCandidates'] ?? 0,
		finalCandidates: values['finalCandidates'] ?? 0,
		declaredSelectorChecks: values['declaredSelectorChecks'] ?? 0,
		uniqueDomQueries: values['uniqueDomQueries'] ?? 0,
		candidateReductionRatio: values['candidateReductionRatio'] ?? 0,
		queryReductionRatio: values['queryReductionRatio'] ?? 0,
		queriesPerRule: values['queriesPerRule'] ?? 0
	});
	const m = metricsView;

	const checks: RuleIndexPerformanceCheck[] = [];

	// Always-on structural invariant: aggregation must never issue more
	// queries than the naive per-rule baseline.
	checks.push(
		Object.freeze({
			id: 'query-dedup-invariant' as const,
			pass: m.uniqueDomQueries <= m.declaredSelectorChecks,
			comparison: 'at-most' as const,
			actual: m.uniqueDomQueries,
			limit: m.declaredSelectorChecks
		})
	);

	if (limits.maxUniqueDomQueries !== undefined) {
		checks.push(
			Object.freeze({
				id: 'max-unique-dom-queries' as const,
				pass: m.uniqueDomQueries <= limits.maxUniqueDomQueries,
				comparison: 'at-most' as const,
				actual: m.uniqueDomQueries,
				limit: limits.maxUniqueDomQueries
			})
		);
	}
	if (limits.maxQueriesPerRule !== undefined) {
		checks.push(
			Object.freeze({
				id: 'max-queries-per-rule' as const,
				pass: m.queriesPerRule <= limits.maxQueriesPerRule,
				comparison: 'at-most' as const,
				actual: m.queriesPerRule,
				limit: limits.maxQueriesPerRule
			})
		);
	}
	if (limits.maxCandidateReductionRatio !== undefined) {
		checks.push(
			Object.freeze({
				id: 'max-candidate-reduction-ratio' as const,
				pass: m.candidateReductionRatio <= limits.maxCandidateReductionRatio,
				comparison: 'at-most' as const,
				actual: m.candidateReductionRatio,
				limit: limits.maxCandidateReductionRatio
			})
		);
	}
	if (limits.maxFinalCandidates !== undefined) {
		checks.push(
			Object.freeze({
				id: 'max-final-candidates' as const,
				pass: m.finalCandidates <= limits.maxFinalCandidates,
				comparison: 'at-most' as const,
				actual: m.finalCandidates,
				limit: limits.maxFinalCandidates
			})
		);
	}
	if (limits.minQueryReductionRatio !== undefined) {
		checks.push(
			Object.freeze({
				id: 'min-query-reduction-ratio' as const,
				pass: m.queryReductionRatio >= limits.minQueryReductionRatio,
				comparison: 'at-least' as const,
				actual: m.queryReductionRatio,
				limit: limits.minQueryReductionRatio
			})
		);
	}

	const failures: PerformanceCheckId[] = [];
	for (const check of checks) {
		if (!check.pass) failures.push(check.id);
	}

	const report: RuleIndexPerformanceReport = Object.freeze({
		version: 1 as const,
		pass: failures.length === 0,
		metrics: metricsView,
		checks: Object.freeze(checks),
		failures: Object.freeze(failures)
	});
	return { ok: true, value: report };
}
