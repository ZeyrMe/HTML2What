import { describe, expect, test } from 'vitest';
import { evaluateRuleCandidates } from '../../src/rules/runtime/dom-index';
import type { DomProbeNode } from '../../src/rules/runtime/dom-probe-contracts';
import { buildUrlRuleIndex } from '../../src/rules/runtime/url-index';

function rule(id: string, match: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, match, ...overrides };
}

function candidates(rules: readonly Record<string, unknown>[]) {
	const index = buildUrlRuleIndex(rules);
	expect(index.ok).toBe(true);
	if (!index.ok) throw new Error(index.error.reason);
	return index.value.query({ host: 'example.com', path: '/docs/read' });
}

function probe(selectors: Record<string, number>) {
	const calls: string[] = [];
	const node: DomProbeNode = Object.freeze({ nodeType: 1 });
	return {
		calls,
		port: {
			querySelector: (selector: string) => {
				calls.push(`one:${selector}`);
				return (selectors[selector] ?? 0) > 0 ? node : null;
			},
			querySelectorAll: (selector: string) => {
				calls.push(`all:${selector}`);
				return Array.from({ length: selectors[selector] ?? 0 }, () => node);
			},
		},
	};
}

describe('RFC-4303 Story B DOM probe and specificity contract', () => {
	test('deduplicates selectors, merges evidence, and filters required/forbidden matches', () => {
		const input = candidates([
			rule('site.article', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'], forbiddenSelectors: ['.ad'] } }),
			rule('site.title', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article', '.title'] } }),
			rule('site.missing', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['.missing'] } }),
		]);
		const fixture = probe({ article: 1, '.ad': 0, '.title': 2, '.missing': 0 });
		const result = evaluateRuleCandidates(fixture.port, input);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(fixture.calls).toEqual(['all:article', 'all:.ad', 'all:.missing', 'all:.title']);
		expect(result.value.probe.totalQueries).toBe(4);
		expect(result.value.probe.sharedSelectors).toBe(1);
		expect(result.value.probe.queries).toContainEqual({ selector: 'article', matched: true, matchCount: 1, method: 'querySelectorAll' });
		expect(result.value.candidates.map(candidate => candidate.rule.id)).toEqual(['site.title', 'site.article']);
		expect(result.value.candidates[0]?.evidence).toContainEqual({ kind: 'dom-required', selector: 'article', matched: true });
		expect(result.value.candidates[0]?.evidence).toContainEqual({ kind: 'dom-required', selector: '.title', matched: true });
		expect(result.value.candidates[1]?.evidence).toContainEqual({ kind: 'dom-forbidden', selector: '.ad', matched: false });
	});

	test('uses the versioned formula and deterministic priority/id tie-breaks', () => {
		const rules = [
			rule('site.alpha', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }),
			rule('site.beta', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article', '.title'] } }),
			rule('site.zeta', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }, { priority: 1 }),
		];
		const fixture = probe({ article: 1, '.title': 1 });
		const ordered = candidates(rules);
		const first = evaluateRuleCandidates(fixture.port, ordered);
		const second = evaluateRuleCandidates(fixture.port, [...ordered].reverse());

		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value).toEqual(second.value);
		expect(first.value.candidates.map(candidate => candidate.rule.id)).toEqual(['site.zeta', 'site.beta', 'site.alpha']);
		expect(first.value.candidates[0]?.score).toEqual({ version: 1, url: 30, dom: 5, priority: 1000, total: 1035 });
		expect(first.value.candidates[1]?.score).toEqual({ version: 1, url: 30, dom: 10, priority: 0, total: 40 });
		expect(first.value.candidates[2]?.score).toEqual({ version: 1, url: 30, dom: 5, priority: 0, total: 35 });
	});

	test('applies excludes from an accepted higher-ranked rule only', () => {
		const input = candidates([
			rule('site.low', { url: { hostnames: ['example.com'] } }, { priority: 1 }),
			rule('site.high', { url: { hostnames: ['example.com'] } }, { priority: 2, excludes: ['site.low'] }),
			rule('site.late', { url: { hostnames: ['example.com'] } }, { priority: 0, excludes: ['site.high'] }),
		]);
		const result = evaluateRuleCandidates(probe({}).port, input);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.candidates.map(candidate => candidate.rule.id)).toEqual(['site.high', 'site.late']);
		expect(result.value.excludedBy).toEqual({ 'site.low': 'site.high' });
	});

	test('falls back to querySelector and records a single-match probe', () => {
		const input = candidates([rule('site.article', { dom: { requiredSelectors: ['article'] } })]);
		const result = evaluateRuleCandidates({ querySelector: () => Object.freeze({ nodeType: 1 }) }, input);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.probe.queries).toEqual([{ selector: 'article', matched: true, matchCount: undefined, method: 'querySelector' }]);
	});

	test('rejects invalid candidates, selectors, ports, and port results without throwing', () => {
		const input = candidates([rule('site.article', { dom: { requiredSelectors: ['article'] } })]);
		expect(evaluateRuleCandidates(null, input)).toEqual({ ok: false, error: { reason: 'port-not-object' } });
		expect(evaluateRuleCandidates({ querySelector: () => { throw new Error('boom'); } }, input)).toEqual({ ok: false, error: { reason: 'port-threw', selector: 'article' } });
		expect(evaluateRuleCandidates({ querySelector: () => ({ nodeType: 'bad' }) }, input)).toEqual({ ok: false, error: { reason: 'port-returned-invalid-node', selector: 'article' } });
		expect(evaluateRuleCandidates({ querySelector: () => null }, [{ ...input[0], extra: true }])).toEqual({ ok: false, error: { reason: 'invalid-candidates', index: 0 } });

		const invalidSelector = { rule: rule('site.invalid', { dom: { requiredSelectors: ['article\n'] } }), hash: '', priority: 0, evidence: [] };
		expect(evaluateRuleCandidates({ querySelector: () => null }, [invalidSelector])).toEqual({ ok: false, error: { reason: 'invalid-selector', selector: 'article\n' } });
	});

	test('deep-freezes the returned report and ranked candidates', () => {
		const result = evaluateRuleCandidates(probe({ article: 1 }).port, candidates([rule('site.article', { dom: { requiredSelectors: ['article'] } })]));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.candidates)).toBe(true);
		expect(Object.isFrozen(result.value.candidates[0])).toBe(true);
		expect(Object.isFrozen(result.value.candidates[0]?.rule)).toBe(true);
		expect(Object.isFrozen(result.value.candidates[0]?.score)).toBe(true);
		expect(Object.isFrozen(result.value.candidates[0]?.evidence)).toBe(true);
		expect(Object.isFrozen(result.value.probe)).toBe(true);
		expect(Object.isFrozen(result.value.probe.queries)).toBe(true);
		expect(Object.isFrozen(result.value.probe.queries[0])).toBe(true);
		expect(Object.isFrozen(result.value.excludedBy)).toBe(true);
	});
});
