import { describe, expect, test } from 'vitest';
import { evaluateRuleCandidates } from '../../src/rules/runtime/dom-index';
import { buildRuleIndexPerformanceMetrics, evaluateRuleIndexPerformanceGate } from '../../src/rules/runtime/rule-index-performance';
import { buildUrlRuleIndex } from '../../src/rules/runtime/url-index';

function rule(id: string, match: Record<string, unknown>): Record<string, unknown> {
	return { id, match };
}

describe('RFC-4303 Story C rule-index performance gate', () => {
	test('produces reproducible candidate and query reduction metrics', () => {
		const rules = [
			rule('site.one', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }),
			rule('site.two', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }),
			rule('site.three', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'], forbiddenSelectors: ['.ad'] } }),
		];
		const index = buildUrlRuleIndex(rules);
		expect(index.ok).toBe(true);
		if (!index.ok) return;
		const candidates = index.value.query({ host: 'example.com', path: '/' });
		const evaluation = evaluateRuleCandidates({
			querySelector: () => null,
			querySelectorAll: (selector: string) => selector === 'article' || selector === '.ad' ? [{ nodeType: 1 }] : [],
		}, candidates);
		expect(evaluation.ok).toBe(true);
		if (!evaluation.ok) return;
		const metrics = buildRuleIndexPerformanceMetrics({ evaluation, candidates, totalRuleCount: 10 });
		expect(metrics.ok).toBe(true);
		if (!metrics.ok) return;
		expect(metrics.value).toMatchObject({
			version: 1,
			totalRules: 10,
			inputCandidates: 3,
			finalCandidates: 2,
			declaredSelectorChecks: 4,
			uniqueDomQueries: 2,
			candidateReductionRatio: 0.6667,
			queryReductionRatio: 0.5,
			queriesPerRule: 0.2,
		});
		const gate = evaluateRuleIndexPerformanceGate(metrics.value, { maxQueriesPerRule: 0.2, minQueryReductionRatio: 0.5 });
		expect(gate.ok).toBe(true);
		if (!gate.ok) return;
		expect(gate.value.pass).toBe(true);
		expect(gate.value.failures).toEqual([]);
		expect(Object.isFrozen(gate.value)).toBe(true);
	});

	test('reports structural and configured threshold failures', () => {
		const gate = evaluateRuleIndexPerformanceGate({
			version: 1,
			totalRules: 4,
			inputCandidates: 4,
			finalCandidates: 4,
			declaredSelectorChecks: 1,
			uniqueDomQueries: 2,
			candidateReductionRatio: 1,
			queryReductionRatio: 2,
			queriesPerRule: 0.5,
		}, { maxUniqueDomQueries: 1, maxFinalCandidates: 2 });
		expect(gate.ok).toBe(true);
		if (!gate.ok) return;
		expect(gate.value.pass).toBe(false);
		expect(gate.value.failures).toEqual(['query-dedup-invariant', 'max-unique-dom-queries', 'max-final-candidates']);
		expect(evaluateRuleIndexPerformanceGate({ version: 1 }, { maxFinalCandidates: -1 })).toEqual({ ok: false, error: { reason: 'invalid-metrics' } });
	});

	test('rejects internally inconsistent metric counts', () => {
	const result = buildRuleIndexPerformanceMetrics({
			evaluation: { candidates: [], probe: { queries: [] } },
			candidates: [{ rule: rule('site.a', { dom: { requiredSelectors: ['article'] } }) }],
			totalRuleCount: 0,
		});
		expect(result).toEqual({ ok: false, error: { reason: 'invalid-counts' } });
	});
});
