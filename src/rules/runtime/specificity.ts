/**
 * RFC-4303 Story B — versioned specificity formula and stable ordering.
 *
 * Specificity is a frozen, versioned, deterministic function of observable
 * evidence only: URL precision, matched DOM required selectors, and the
 * rule's explicit priority. No randomness, no insertion order, no wall
 * clock. The formula is pinned by `SPECIFICITY_FORMULA_VERSION`; changing
 * any weight requires a new version integer so persisted scores remain
 * comparable across engine releases.
 *
 * Formula v1 (integer components):
 *   urlPrecision = max over URL evidence: hostname-exact 30,
 *                  hostname-suffix 20, path-prefix 10, url-any 0
 *                  (precision, not sum — one axis, most precise match wins)
 *   domEvidence  = 5 per matched `requiredSelectors` selector
 *   priority     = priority * 1000 (explicit priority dominates evidence)
 *   total        = urlPrecision + domEvidence + priority
 *
 * Ordering (stable, total):
 *   1. total descending
 *   2. priority descending (explicit tie-break, kept even though priority
 *      already dominates the total)
 *   3. rule id ascending in code-unit order
 *
 * Module constraints: pure, DOM-free, no `any`, no type-escape assertions,
 * no metaprogramming; all exported values are deeply frozen; never throws.
 */

import type { UrlMatchEvidence } from './contracts';
import type {
	RuleEvidence,
	SpecificityScore
} from './dom-probe-contracts';

/** Pins the scoring semantics of this module. */
export const SPECIFICITY_FORMULA_VERSION = 1 as const;

/**
 * Frozen v1 weights. Public and enumerable so tests and tooling can pin
 * the exact first-version formula (the RFC open question: weights are
 * calibrated by a conflict corpus before the RFC can be accepted; any
 * change bumps the version).
 */
export const SPECIFICITY_V1_WEIGHTS: Readonly<{
	readonly urlHostnameExact: number;
	readonly urlHostnameSuffix: number;
	readonly urlPathPrefix: number;
	readonly urlAny: number;
	readonly domRequiredMatch: number;
	readonly priorityUnit: number;
}> = Object.freeze({
	urlHostnameExact: 30,
	urlHostnameSuffix: 20,
	urlPathPrefix: 10,
	urlAny: 0,
	domRequiredMatch: 5,
	priorityUnit: 1000
});

/** URL-precision component: the most precise matched URL evidence wins. */
function urlPrecisionV1(urlEvidence: readonly UrlMatchEvidence[]): number {
	let score = SPECIFICITY_V1_WEIGHTS.urlAny;
	for (const entry of urlEvidence) {
		if (entry.kind === 'hostname-exact') {
			if (score < SPECIFICITY_V1_WEIGHTS.urlHostnameExact) {
				score = SPECIFICITY_V1_WEIGHTS.urlHostnameExact;
			}
		} else if (entry.kind === 'hostname-suffix') {
			if (score < SPECIFICITY_V1_WEIGHTS.urlHostnameSuffix) {
				score = SPECIFICITY_V1_WEIGHTS.urlHostnameSuffix;
			}
		} else if (entry.kind === 'path-prefix') {
			if (score < SPECIFICITY_V1_WEIGHTS.urlPathPrefix) {
				score = SPECIFICITY_V1_WEIGHTS.urlPathPrefix;
			}
		}
	}
	return score;
}

/** Count matched `dom-required` evidence entries. */
function domEvidenceV1(evidence: readonly RuleEvidence[]): number {
	let count = 0;
	for (const entry of evidence) {
		if (entry.kind === 'dom-required' && entry.matched) count++;
	}
	return count * SPECIFICITY_V1_WEIGHTS.domRequiredMatch;
}

/**
 * Compute the v1 specificity score. Pure: same evidence → same frozen
 * score. Non-finite priorities are clamped to 0 defensively (validated
 * upstream as finite; the clamp only guards arithmetic).
 */
export function computeSpecificityV1(input: {
	readonly evidence: readonly RuleEvidence[];
	readonly priority: number;
}): SpecificityScore {
	const urlEvidence: UrlMatchEvidence[] = [];
	for (const entry of input.evidence) {
		if (
			entry.kind === 'url-any' ||
			entry.kind === 'hostname-exact' ||
			entry.kind === 'hostname-suffix' ||
			entry.kind === 'path-prefix'
		) {
			urlEvidence.push(entry);
		}
	}
	const url = urlPrecisionV1(urlEvidence);
	const dom = domEvidenceV1(input.evidence);
	const clampedPriority =
		typeof input.priority === 'number' && Number.isFinite(input.priority) ? input.priority : 0;
	const priority = clampedPriority * SPECIFICITY_V1_WEIGHTS.priorityUnit;
	return Object.freeze({
		version: SPECIFICITY_FORMULA_VERSION,
		url,
		dom,
		priority,
		total: url + dom + priority
	});
}

/**
 * Stable total ordering for ranked candidates: total desc, priority desc,
 * rule id ascending (code-unit order). Never returns 0 for distinct ids,
 * so sorting is deterministic regardless of input order.
 */
export function compareSpecificity(
	a: { readonly rule: { readonly id: string }; readonly score: SpecificityScore },
	b: { readonly rule: { readonly id: string }; readonly score: SpecificityScore }
): number {
	if (a.score.total !== b.score.total) return b.score.total - a.score.total;
	if (a.score.priority !== b.score.priority) return b.score.priority - a.score.priority;
	if (a.rule.id !== b.rule.id) return a.rule.id < b.rule.id ? -1 : 1;
	return 0;
}
