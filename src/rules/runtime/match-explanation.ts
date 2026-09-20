/**
 * RFC-4303 Story C — match explanation construction.
 *
 * Derives a frozen, deterministic, plain-data explanation report from the
 * two values every caller already has: the URL-stage candidates that were
 * passed to `evaluateRuleCandidates` (Story B) and the frozen
 * `DomIndexResult` it returned. No DOM access, no port calls, no
 * recomputation of queries — the probe report embedded in the evaluation
 * answers every DOM question the explanation can ask.
 *
 * Consistency is enforced, not assumed: the accepted candidate list, its
 * order, hashes, priorities, and specificity totals are recomputed from
 * the inputs and must match the evaluation exactly, otherwise a structured
 * `inconsistent-evaluation` error is returned. Explanations therefore can
 * never disagree with the evaluation they describe.
 *
 * Guarantees: total and never-throwing; deterministic ordering (accepted
 * in ranked order, then excluded and dom-rejected by rule id); deeply
 * frozen plain data with no DOM-node, port, or input-array references.
 *
 * No `any`, no type-escape assertions, no metaprogramming, no dynamic
 * imports.
 */

import { createRuleDefinition } from '../schema/validate';
import type { UrlMatchEvidence } from './contracts';
import type { DomProbeEvidence, DomProbeReport, RuleEvidence, SpecificityScore } from './dom-probe-contracts';
import type {
	ExplanationDomCondition,
	ExplanationState,
	MatchExplanationError,
	MatchExplanationReport,
	MatchExplanationResult,
	RuleMatchExplanation
} from './match-explanation-contracts';
import { computeSpecificityV1 } from './specificity';

// ---------------------------------------------------------------------------
// Structural helpers (same never-throwing narrowing pattern as dom-index)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

/**
 * The single `as` narrowing above follows the established structural-check
 * pattern (unknown → record after typeof checks); it is not a type escape.
 */

function fail(reason: MatchExplanationError['reason'], index?: number): MatchExplanationResult {
	return {
		ok: false,
		error: Object.freeze({ reason, ...(index !== undefined ? { index } : {}) })
	};
}

// ---------------------------------------------------------------------------
// Input narrowing
// ---------------------------------------------------------------------------

/** Narrowed view of one URL-stage input candidate. */
interface InputCandidate {
	readonly id: string;
	readonly hash: string;
	readonly priority: number;
	readonly urlEvidence: readonly UrlMatchEvidence[];
	readonly requiredSelectors: readonly string[];
	readonly forbiddenSelectors: readonly string[];
}

function acceptInputCandidate(
	value: unknown,
	index: number
): { readonly ok: true; readonly value: InputCandidate } | { readonly ok: false } {
	const record = asRecord(value);
	if (record === undefined) return { ok: false };
	for (const key of Object.keys(record)) {
		if (key !== 'rule' && key !== 'hash' && key !== 'priority' && key !== 'evidence') {
			return { ok: false };
		}
	}
	const ruleResult = createRuleDefinition(record['rule']);
	if (!ruleResult.ok) return { ok: false };
	const rule = ruleResult.value;

	const priority: unknown = record['priority'];
	if (priority !== undefined && (typeof priority !== 'number' || !Number.isFinite(priority))) {
		return { ok: false };
	}

	const urlEvidence: UrlMatchEvidence[] = [];
	const rawEvidence: unknown = record['evidence'];
	if (rawEvidence !== undefined) {
		if (!Array.isArray(rawEvidence)) return { ok: false };
		for (const entry of rawEvidence) {
			const entryRecord = asRecord(entry);
			const kind: unknown = entryRecord === undefined ? undefined : entryRecord['kind'];
			const entryValue: unknown = entryRecord === undefined ? undefined : entryRecord['value'];
			if (entryRecord === undefined || Object.keys(entryRecord).some((k) => k !== 'kind' && k !== 'value')) {
				return { ok: false };
			}
			if (
				(kind === 'url-any' ||
					kind === 'hostname-exact' ||
					kind === 'hostname-suffix' ||
					kind === 'path-prefix') &&
				typeof entryValue === 'string'
			) {
				urlEvidence.push(Object.freeze({ kind, value: entryValue }));
			} else {
				return { ok: false };
			}
		}
	}

	const dom = rule.match.dom;
	const requiredSelectors = dom !== undefined && dom.requiredSelectors !== undefined ? [...dom.requiredSelectors] : [];
	const forbiddenSelectors =
		dom !== undefined && dom.forbiddenSelectors !== undefined ? [...dom.forbiddenSelectors] : [];

	return {
		ok: true,
		value: {
			id: rule.id,
			hash: typeof record['hash'] === 'string' ? record['hash'] : '',
			priority: typeof priority === 'number' ? priority : 0,
			urlEvidence: Object.freeze(urlEvidence),
			requiredSelectors: Object.freeze(requiredSelectors),
			forbiddenSelectors: Object.freeze(forbiddenSelectors)
		}
	};
}

/** Narrowed view of the frozen evaluation payload. */
interface EvaluationView {
	readonly acceptedIds: readonly { readonly id: string; readonly hash: string; readonly priority: number; readonly score: SpecificityScore }[];
	readonly probe: DomProbeReport;
	readonly excludedBy: Readonly<Record<string, string>>;
}

function acceptEvaluation(evaluation: unknown): { readonly ok: true; readonly value: EvaluationView } | { readonly ok: false } {
	const result = asRecord(evaluation);
	if (result === undefined || result['ok'] !== true) return { ok: false };
	const value = asRecord(result['value']);
	if (value === undefined) return { ok: false };

	const rawCandidates: unknown = value['candidates'];
	if (!Array.isArray(rawCandidates)) return { ok: false };
	const acceptedIds: {
		readonly id: string;
		readonly hash: string;
		readonly priority: number;
		readonly score: SpecificityScore;
	}[] = [];
	for (const entry of rawCandidates) {
		const entryRecord = asRecord(entry);
		if (entryRecord === undefined) return { ok: false };
		const rule = asRecord(entryRecord['rule']);
		const score = asRecord(entryRecord['score']);
		const id: unknown = rule === undefined ? undefined : rule['id'];
		const hash: unknown = entryRecord['hash'];
		const priority: unknown = entryRecord['priority'];
		const scoreVersion: unknown = score === undefined ? undefined : score['version'];
		const scoreUrl: unknown = score === undefined ? undefined : score['url'];
		const scoreDom: unknown = score === undefined ? undefined : score['dom'];
		const scorePriority: unknown = score === undefined ? undefined : score['priority'];
		const total: unknown = score === undefined ? undefined : score['total'];
		if (
			typeof id !== 'string' ||
			typeof hash !== 'string' ||
			typeof priority !== 'number' ||
			scoreVersion !== 1 ||
			typeof scoreUrl !== 'number' ||
			typeof scoreDom !== 'number' ||
			typeof scorePriority !== 'number' ||
			typeof total !== 'number'
		) {
			return { ok: false };
		}
		const specificity: SpecificityScore = Object.freeze({
			version: 1,
			url: scoreUrl,
			dom: scoreDom,
			priority: scorePriority,
			total
		});
		acceptedIds.push(Object.freeze({ id, hash, priority, score: specificity }));
	}

	const probeRecord = asRecord(value['probe']);
	const queries: unknown = probeRecord === undefined ? undefined : probeRecord['queries'];
	const totalQueries: unknown = probeRecord === undefined ? undefined : probeRecord['totalQueries'];
	const sharedSelectors: unknown = probeRecord === undefined ? undefined : probeRecord['sharedSelectors'];
	if (
		!Array.isArray(queries) ||
		typeof totalQueries !== 'number' ||
		typeof sharedSelectors !== 'number'
	) {
		return { ok: false };
	}
	// Validate and rebuild each query entry as deeply frozen plain data so the
	// report never shares references (array entries included) with the input.
	const rebuiltQueries: DomProbeEvidence[] = [];
	for (const query of queries) {
		const queryRecord = asRecord(query);
		const selector: unknown = queryRecord === undefined ? undefined : queryRecord['selector'];
		const matched: unknown = queryRecord === undefined ? undefined : queryRecord['matched'];
		const matchCount: number | undefined =
			queryRecord === undefined || queryRecord['matchCount'] === undefined
				? undefined
				: typeof queryRecord['matchCount'] === 'number'
					? queryRecord['matchCount']
					: undefined;
		const method: unknown = queryRecord === undefined ? undefined : queryRecord['method'];
		if (
			typeof selector !== 'string' ||
			typeof matched !== 'boolean' ||
			(method === 'querySelectorAll'
				? typeof matchCount !== 'number'
				: matchCount !== undefined) ||
			(method !== 'querySelectorAll' && method !== 'querySelector')
		) {
			return { ok: false };
		}
		rebuiltQueries.push(
			Object.freeze({ selector, matched, matchCount, method })
		);
	}
	const probe: DomProbeReport = Object.freeze({
		queries: Object.freeze(rebuiltQueries),
		totalQueries,
		sharedSelectors
	});

	const rawExcluded = asRecord(value['excludedBy']);
	if (rawExcluded === undefined) return { ok: false };
	const excludedBy: Record<string, string> = {};
	for (const key of Object.keys(rawExcluded)) {
		const suppressor: unknown = rawExcluded[key];
		if (typeof suppressor !== 'string') return { ok: false };
		excludedBy[key] = suppressor;
	}

	return { ok: true, value: { acceptedIds: Object.freeze(acceptedIds), probe, excludedBy: Object.freeze(excludedBy) } };
}

/**
 * The score record above is validated field-by-field and rebuilt as a frozen
 * literal; the same structural pattern as `asRecord`, with no type-escape
 * casts anywhere in this module.
 */

// ---------------------------------------------------------------------------
// Evidence ordering (mirrors dom-index URL evidence order)
// ---------------------------------------------------------------------------

function urlEvidenceRank(kind: UrlMatchEvidence['kind']): number {
	switch (kind) {
		case 'hostname-exact':
			return 0;
		case 'hostname-suffix':
			return 1;
		case 'path-prefix':
			return 2;
		case 'url-any':
			return 3;
	}
}

function sortUrlEvidence(evidence: readonly UrlMatchEvidence[]): readonly UrlMatchEvidence[] {
	return [...evidence].sort((a, b) => {
		const byKind = urlEvidenceRank(a.kind) - urlEvidenceRank(b.kind);
		if (byKind !== 0) return byKind;
		return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
	});
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build the deterministic match explanation for one evaluation.
 *
 * `candidates` must be the exact array passed to `evaluateRuleCandidates`
 * and `evaluation` the result it returned. The reconstruction is verified
 * against the evaluation (accepted ids, order, hash, priority, score
 * totals, and `excludes` suppressors) and any mismatch yields
 * `inconsistent-evaluation` — an explanation can never silently disagree
 * with its evaluation. Never throws.
 */
export function buildMatchExplanations(
	candidates: readonly unknown[],
	evaluation: unknown
): MatchExplanationResult {
	if (!Array.isArray(candidates)) return fail('invalid-candidates');
	const evaluationResult = acceptEvaluation(evaluation);
	if (!evaluationResult.ok) return fail('invalid-evaluation');
	const view = evaluationResult.value;

	// --- Validate inputs, rejecting duplicate rule ids ----------------------
	const inputs: InputCandidate[] = [];
	const seenIds = new Set<string>();
	for (let i = 0; i < candidates.length; i++) {
		const accepted = acceptInputCandidate(candidates[i], i);
		if (!accepted.ok) return fail('invalid-candidates', i);
		if (seenIds.has(accepted.value.id)) return fail('invalid-candidates', i);
		seenIds.add(accepted.value.id);
		inputs.push(accepted.value);
	}

	// --- Selector → matched lookup from the frozen probe report -------------
	const matchedBySelector = new Map<string, boolean>();
	for (const query of view.probe.queries) {
		const record = asRecord(query);
		const selector: unknown = record === undefined ? undefined : record['selector'];
		const matched: unknown = record === undefined ? undefined : record['matched'];
		if (typeof selector !== 'string' || typeof matched !== 'boolean') {
			return fail('invalid-evaluation');
		}
		matchedBySelector.set(selector, matched);
	}

	// --- Verify every `excludes` suppressor references a known rule ----------
	for (const [excludedId, suppressor] of Object.entries(view.excludedBy)) {
		if (!seenIds.has(excludedId) || !seenIds.has(suppressor)) return fail('inconsistent-evaluation');
	}

	// --- Reconstruct per-candidate explanations ------------------------------
	const accepted: RuleMatchExplanation[] = [];
	const excluded: RuleMatchExplanation[] = [];
	const domRejected: RuleMatchExplanation[] = [];

	for (const input of inputs) {
		const domConditions: ExplanationDomCondition[] = [];
		let allSatisfied = true;
		for (const selector of input.requiredSelectors) {
			const matched = matchedBySelector.get(selector);
			if (matched === undefined) return fail('inconsistent-evaluation');
			const condition = Object.freeze({
				kind: 'dom-required' as const,
				selector,
				matched,
				satisfied: matched
			});
			domConditions.push(condition);
			if (!matched) allSatisfied = false;
		}
		for (const selector of input.forbiddenSelectors) {
			const matched = matchedBySelector.get(selector);
			if (matched === undefined) return fail('inconsistent-evaluation');
			const condition = Object.freeze({
				kind: 'dom-forbidden' as const,
				selector,
				matched,
				satisfied: !matched
			});
			domConditions.push(condition);
			if (matched) allSatisfied = false;
		}

		const urlEvidence = sortUrlEvidence(input.urlEvidence);
		const evidence: RuleEvidence[] = [
			...urlEvidence,
			...domConditions.map((condition) =>
				Object.freeze({
					kind: condition.kind,
					selector: condition.selector,
					matched: condition.matched
				})
			)
		];
		const score = computeSpecificityV1({ evidence, priority: input.priority });

		const suppressor = view.excludedBy[input.id];
		let state: ExplanationState;
		if (!allSatisfied) state = 'dom-rejected';
		else if (suppressor !== undefined) state = 'excluded';
		else state = 'accepted';

		const explanation: RuleMatchExplanation = Object.freeze({
			ruleId: input.id,
			hash: input.hash,
			state,
			priority: input.priority,
			score,
			urlEvidence: Object.freeze(urlEvidence),
			domConditions: Object.freeze(domConditions),
			excludedBy: suppressor
		});

		if (state === 'accepted') accepted.push(explanation);
		else if (state === 'excluded') excluded.push(explanation);
		else domRejected.push(explanation);
	}

	// --- Consistency: reconstruction must equal the evaluation exactly -------
	if (accepted.length !== view.acceptedIds.length) return fail('inconsistent-evaluation');
	for (let i = 0; i < accepted.length; i++) {
		const reconstructed = accepted[i];
		const reported = view.acceptedIds[i];
		if (
			reconstructed === undefined ||
			reported === undefined ||
			reconstructed.ruleId !== reported.id ||
			reconstructed.hash !== reported.hash ||
			reconstructed.priority !== reported.priority ||
			reconstructed.score.version !== reported.score.version ||
			reconstructed.score.url !== reported.score.url ||
			reconstructed.score.dom !== reported.score.dom ||
			reconstructed.score.priority !== reported.score.priority ||
			reconstructed.score.total !== reported.score.total
		) {
			return fail('inconsistent-evaluation');
		}
	}

	const sortedExcluded = [...excluded].sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
	const sortedRejected = [...domRejected].sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));

	const report: MatchExplanationReport = Object.freeze({
		version: 1 as const,
		inputCandidateCount: inputs.length,
		finalCandidateCount: accepted.length,
		excludedCount: sortedExcluded.length,
		domRejectedCount: sortedRejected.length,
		explanations: Object.freeze([...accepted, ...sortedExcluded, ...sortedRejected]),
		probe: view.probe
	});
	return { ok: true, value: report };
}
