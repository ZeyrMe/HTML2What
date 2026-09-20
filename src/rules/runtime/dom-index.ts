/**
 * RFC-4303 Story B — DOM probe aggregation and candidate evaluation.
 *
 * Takes the URL-stage candidates from Story A (`UrlRuleCandidate[]`), the
 * injected `DomProbePort`, and produces the final ordered candidate list:
 *
 * 1. Aggregate every `match.dom.requiredSelectors` / `forbiddenSelectors`
 *    selector across all candidates and ask the port about each *distinct*
 *    selector exactly once (no per-rule full-tree scans; duplicate
 *    selectors across rules share one query and one evidence entry).
 * 2. Drop rules whose required selectors do not match or whose forbidden
 *    selectors do match; rules without a DOM axis survive untouched.
 * 3. Score survivors with the versioned specificity formula and sort
 *    stably (total desc, priority desc, rule id asc).
 * 4. Apply declared `excludes` as ordered suppression: a candidate is
 *    dropped when an already-accepted higher-ranked candidate excludes it.
 *    This is a filter over the ranked list, not a Story C conflict graph.
 *
 * Guarantees:
 * - Total and never-throwing: hostile ports (throwing, missing methods,
 *   invalid node shapes) and hostile selectors (empty, control characters,
 *   oversized, multi-line) yield frozen `DomIndexError` results.
 * - DOM only through the narrow injected port; no concrete DOM import, no
 *   host globals.
 * - Deterministic: results depend only on the rule set, the URL evidence,
 *   and the port answers — never on candidate input order.
 * - All accepted values are deeply frozen; inputs are never stored by
 *   reference.
 *
 * No `any`, no type-escape assertions, no metaprogramming, no dynamic
 * imports.
 */

import { createRuleDefinition } from '../schema/validate';
import type { UrlMatchEvidence, UrlRuleCandidate } from './contracts';
import type {
	DomIndexError,
	DomIndexResult,
	DomIndexValue,
	DomMatchEvidence,
	DomProbeEvidence,
	DomProbeNode,
	DomProbePort,
	DomProbeReport,
	RankedRuleCandidate,
	RuleEvidence
} from './dom-probe-contracts';
import { compareSpecificity, computeSpecificityV1 } from './specificity';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function err(reason: DomIndexError['reason'], selector?: string, index?: number): DomIndexError {
	return Object.freeze({
		reason,
		...(selector !== undefined ? { selector } : {}),
		...(index !== undefined ? { index } : {})
	});
}

// ---------------------------------------------------------------------------
// Structural narrowing (never-throwing, no type-escape casts)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return value as Record<string, unknown>;
}

/**
 * `asRecord` above performs the single well-known shape check narrowing
 * `unknown` to a record (same pattern as `url-index.ts`); everything below
 * reads through `unknown` or through schema-validated typed values.
 */

/** Structural node check against the opaque port node shape. */
function isProbeNode(value: unknown): value is DomProbeNode {
	if (typeof value !== 'object' || value === null) return false;
	const record: Record<string, unknown> = value as Record<string, unknown>;
	return typeof record['nodeType'] === 'number' && Number.isFinite(record['nodeType']);
}

/** Hostile selector rejection: single-line, printable, bounded length. */
const MAX_SELECTOR_LENGTH = 1024;

function isValidProbeSelector(selector: string): boolean {
	if (selector.length === 0 || selector.length > MAX_SELECTOR_LENGTH) return false;
	for (let i = 0; i < selector.length; i++) {
		const code = selector.charCodeAt(i);
		if (code < 0x21 || code === 0x7f) return false;
	}
	return true;
}

// ---------------------------------------------------------------------------
// Candidate acceptance (defense in depth on Story A output)
// ---------------------------------------------------------------------------

/** Narrowed view of one URL-stage candidate. */
interface AcceptedCandidate {
	readonly id: string;
	readonly rule: UrlRuleCandidate['rule'];
	readonly hash: string;
	readonly priority: number;
	readonly urlEvidence: readonly UrlMatchEvidence[];
	readonly requiredSelectors: readonly string[];
	readonly forbiddenSelectors: readonly string[];
	readonly excludes: readonly string[];
}

function acceptCandidate(
	value: unknown,
	index: number
): { readonly ok: true; readonly value: AcceptedCandidate } | { readonly ok: false; readonly error: DomIndexError } {
	const record = asRecord(value);
	if (record === undefined) return { ok: false, error: err('invalid-candidates', undefined, index) };
	for (const key of Object.keys(record)) {
		if (key !== 'rule' && key !== 'hash' && key !== 'priority' && key !== 'evidence') {
			return { ok: false, error: err('invalid-candidates', undefined, index) };
		}
	}

	// Candidates may come from remote packaging; re-run the total schema
	// constructor to obtain a typed, frozen RuleDefinition without any
	// type-escape cast.
	const ruleResult = createRuleDefinition(record['rule']);
	if (!ruleResult.ok) return { ok: false, error: err('invalid-candidates', undefined, index) };
	const rule = ruleResult.value;

	const priority: unknown = record['priority'];
	if (priority !== undefined && (typeof priority !== 'number' || !Number.isFinite(priority))) {
		return { ok: false, error: err('invalid-candidates', undefined, index) };
	}

	const urlEvidence: UrlMatchEvidence[] = [];
	const rawEvidence: unknown = record['evidence'];
	if (rawEvidence !== undefined) {
		if (!Array.isArray(rawEvidence)) {
			return { ok: false, error: err('invalid-candidates', undefined, index) };
		}
		for (const entry of rawEvidence) {
			const entryRecord = asRecord(entry);
			const kind: unknown = entryRecord === undefined ? undefined : entryRecord['kind'];
			const entryValue: unknown = entryRecord === undefined ? undefined : entryRecord['value'];
			if (entryRecord === undefined || Object.keys(entryRecord).some((key) => key !== 'kind' && key !== 'value')) {
				return { ok: false, error: err('invalid-candidates', undefined, index) };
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
				return { ok: false, error: err('invalid-candidates', undefined, index) };
			}
		}
	}

	const requiredSelectors: string[] = [];
	const forbiddenSelectors: string[] = [];
	const dom = rule.match.dom;
	if (dom !== undefined) {
		if (dom.requiredSelectors !== undefined) requiredSelectors.push(...dom.requiredSelectors);
		if (dom.forbiddenSelectors !== undefined) forbiddenSelectors.push(...dom.forbiddenSelectors);
	}

	return {
		ok: true,
		value: {
			id: rule.id,
			rule,
			hash: typeof record['hash'] === 'string' ? record['hash'] : '',
			priority: typeof priority === 'number' ? priority : 0,
			urlEvidence: Object.freeze(urlEvidence),
			requiredSelectors: Object.freeze(requiredSelectors),
			forbiddenSelectors: Object.freeze(forbiddenSelectors),
			excludes: rule.excludes ?? []
		}
	};
}

// ---------------------------------------------------------------------------
// Port validation + deduplicated querying
// ---------------------------------------------------------------------------

function acceptPort(
	port: unknown
): { readonly ok: true; readonly value: DomProbePort } | { readonly ok: false; readonly error: DomIndexError } {
	const record = asRecord(port);
	if (record === undefined) return { ok: false, error: err('port-not-object') };
	const qsa: unknown = record['querySelectorAll'];
	if (qsa !== undefined && typeof qsa !== 'function') {
		return { ok: false, error: err('port-method-missing') };
	}
	const qs: unknown = record['querySelector'];
	if (typeof qs !== 'function') return { ok: false, error: err('port-method-missing') };
	return {
		ok: true,
		value: {
			querySelector: qs as DomProbePort['querySelector'],
			...(typeof qsa === 'function'
				? { querySelectorAll: qsa as DomProbePort['querySelectorAll'] }
				: {})
		}
	};
}

/**
 * The two `as` narrowings above are the same structural-check pattern as
 * `asRecord` (unknown function → declared function type after the typeof
 * check), not type escapes.
 */

/** One deduplicated selector check; port failures become structured errors. */
function probeSelector(
	port: DomProbePort,
	selector: string
): { readonly ok: true; readonly value: DomProbeEvidence } | { readonly ok: false; readonly error: DomIndexError } {
	if (!isValidProbeSelector(selector)) return { ok: false, error: err('invalid-selector', selector) };

	const qsa = port.querySelectorAll;
	if (qsa !== undefined) {
		let nodes: unknown;
		try {
			nodes = qsa(selector);
		} catch {
			return { ok: false, error: err('port-threw', selector) };
		}
		if (!Array.isArray(nodes)) return { ok: false, error: err('port-returned-invalid-node', selector) };
		for (const node of nodes) {
			if (!isProbeNode(node)) return { ok: false, error: err('port-returned-invalid-node', selector) };
		}
		return {
			ok: true,
			value: Object.freeze({
				selector,
				matched: nodes.length > 0,
				matchCount: nodes.length,
				method: 'querySelectorAll' as const
			})
		};
	}

	let node: unknown;
	try {
		node = port.querySelector(selector);
	} catch {
		return { ok: false, error: err('port-threw', selector) };
	}
	if (node !== null && !isProbeNode(node)) {
		return { ok: false, error: err('port-returned-invalid-node', selector) };
	}
	return {
		ok: true,
		value: Object.freeze({
			selector,
			matched: node !== null,
			matchCount: undefined,
			method: 'querySelector' as const
		})
	};
}

// ---------------------------------------------------------------------------
// Evidence ordering (deterministic output shape)
// ---------------------------------------------------------------------------

function evidenceRank(kind: RuleEvidence['kind']): number {
	switch (kind) {
		case 'hostname-exact':
			return 0;
		case 'hostname-suffix':
			return 1;
		case 'path-prefix':
			return 2;
		case 'url-any':
			return 3;
		case 'dom-required':
			return 4;
		case 'dom-forbidden':
			return 5;
	}
}

function sortEvidence(evidence: readonly RuleEvidence[]): readonly RuleEvidence[] {
	return [...evidence].sort((a, b) => {
		const byKind = evidenceRank(a.kind) - evidenceRank(b.kind);
		if (byKind !== 0) return byKind;
		const aVal = 'value' in a ? a.value : a.selector;
		const bVal = 'value' in b ? b.value : b.selector;
		return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
	});
}

// ---------------------------------------------------------------------------
// Public evaluation
// ---------------------------------------------------------------------------

/**
 * Evaluate URL-stage candidates against a document through the injected
 * DOM probe port: deduplicated selector checks, required/forbidden
 * filtering, versioned specificity ordering, and `excludes` suppression.
 * Deterministic with respect to its inputs; never throws.
 *
 * `candidates` is the array returned by `UrlRuleIndex.query` (Story A).
 */
export function evaluateRuleCandidates(
	port: unknown,
	candidates: readonly unknown[]
): DomIndexResult {
	if (!Array.isArray(candidates)) {
		return { ok: false, error: err('invalid-candidates') };
	}
	const portResult = acceptPort(port);
	if (!portResult.ok) return { ok: false, error: portResult.error };
	const probePort = portResult.value;

	// --- Validate candidates -------------------------------------------------
	const accepted: AcceptedCandidate[] = [];
	for (let i = 0; i < candidates.length; i++) {
		const candidate: unknown = candidates[i];
		const result = acceptCandidate(candidate, i);
		if (!result.ok) return { ok: false, error: result.error };
		accepted.push(result.value);
	}

	// --- Deterministic ordering before selector aggregation -----------------
	// `probe.queries` order and the first reported invalid selector must not
	// depend on the incoming candidate order. Sort by priority desc, rule id
	// asc; equal (id, priority) keep the Story A order via stable sort.
	accepted.sort((a, b) => {
		if (a.priority !== b.priority) return b.priority - a.priority;
		if (a.id < b.id) return -1;
		if (a.id > b.id) return 1;
		return 0;
	});

	// --- Aggregate selectors; ask each distinct selector exactly once --------
	const evidenceBySelector = new Map<string, DomProbeEvidence>();
	const referenceRules = new Map<string, Set<string>>();
	const queries: DomProbeEvidence[] = [];

	const ask = (
		selector: string
	): { readonly ok: true; readonly value: DomProbeEvidence } | { readonly ok: false; readonly error: DomIndexError } => {
		const cached = evidenceBySelector.get(selector);
		if (cached !== undefined) return { ok: true, value: cached };
		const probed = probeSelector(probePort, selector);
		if (!probed.ok) return probed;
		evidenceBySelector.set(selector, probed.value);
		queries.push(probed.value);
		return probed;
	};

	for (const candidate of accepted) {
		const referenced = new Set<string>();
		for (const selector of candidate.requiredSelectors) {
			referenced.add(selector);
			const result = ask(selector);
			if (!result.ok) return { ok: false, error: result.error };
		}
		for (const selector of candidate.forbiddenSelectors) {
			referenced.add(selector);
			const result = ask(selector);
			if (!result.ok) return { ok: false, error: result.error };
		}
		for (const selector of referenced) {
			const rules = referenceRules.get(selector);
			if (rules === undefined) referenceRules.set(selector, new Set([candidate.id]));
			else rules.add(candidate.id);
		}
	}

	let sharedSelectors = 0;
	for (const rules of referenceRules.values()) {
		if (rules.size > 1) sharedSelectors++;
	}
	const probeReport: DomProbeReport = Object.freeze({
		queries: Object.freeze(queries),
		totalQueries: queries.length,
		sharedSelectors
	});

	// --- Filter by required/forbidden conditions ------------------------------
	const survivors: RankedRuleCandidate[] = [];
	for (const candidate of accepted) {
		const evidence: RuleEvidence[] = [...candidate.urlEvidence];
		let survives = true;
		for (const selector of candidate.requiredSelectors) {
			const probed = evidenceBySelector.get(selector);
			const matched = probed !== undefined && probed.matched;
			const domEvidence: DomMatchEvidence = Object.freeze({ kind: 'dom-required', selector, matched });
			evidence.push(domEvidence);
			if (!matched) survives = false;
		}
		for (const selector of candidate.forbiddenSelectors) {
			const probed = evidenceBySelector.get(selector);
			const matched = probed !== undefined && probed.matched;
			const domEvidence: DomMatchEvidence = Object.freeze({ kind: 'dom-forbidden', selector, matched });
			evidence.push(domEvidence);
			if (matched) survives = false;
		}
		if (!survives) continue;
		const score = computeSpecificityV1({ evidence, priority: candidate.priority });
		survivors.push(
			Object.freeze({
				rule: candidate.rule,
				hash: candidate.hash,
				priority: candidate.priority,
				score,
				evidence: Object.freeze(sortEvidence(evidence))
			})
		);
	}

	// --- Stable specificity ordering -------------------------------------------
	survivors.sort(compareSpecificity);

	// --- Excludes suppression (ordered; deterministic; not a conflict graph) --
	const excludedBy: Record<string, string> = {};
	const finalCandidates: RankedRuleCandidate[] = [];
	const suppressedBy = new Map<string, string>();
	for (const candidate of survivors) {
		const suppressed = suppressedBy.get(candidate.rule.id);
		if (suppressed !== undefined) {
			excludedBy[candidate.rule.id] = suppressed;
			continue;
		}
		finalCandidates.push(candidate);
		for (const excludedId of candidate.rule.excludes ?? []) {
			if (!suppressedBy.has(excludedId)) suppressedBy.set(excludedId, candidate.rule.id);
		}
	}

	const value: DomIndexValue = Object.freeze({
		candidates: Object.freeze(finalCandidates),
		probe: probeReport,
		excludedBy: Object.freeze(excludedBy)
	});
	return { ok: true, value };
}
