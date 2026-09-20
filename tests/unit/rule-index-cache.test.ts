import { describe, expect, test } from 'vitest';
import { evaluateRuleCandidates } from '../../src/rules/runtime/dom-index';
import { buildMatchExplanations } from '../../src/rules/runtime/match-explanation';
import { createRuleIndexCache, resolveDocumentId } from '../../src/rules/runtime/rule-index-cache';
import { buildUrlRuleIndex } from '../../src/rules/runtime/url-index';

function rule(id: string, match: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, match, ...overrides };
}

function candidates(rules: readonly Record<string, unknown>[]) {
	const index = buildUrlRuleIndex(rules);
	expect(index.ok).toBe(true);
	if (!index.ok) throw new Error(index.error.reason);
	return index.value.query({ host: 'example.com', path: '/docs' });
}

function evaluated() {
	const input = candidates([
		rule('site.accepted', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }, { priority: 2, excludes: ['site.excluded'] }),
		rule('site.excluded', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['article'] } }),
		rule('site.rejected', { url: { hostnames: ['example.com'] }, dom: { requiredSelectors: ['.missing'] } }),
	]);
	const result = evaluateRuleCandidates(
		{
			querySelectorAll: (selector: string) => selector === 'article' ? [{ nodeType: 1 }] : [],
			querySelector: () => null,
		},
		input
	);
	expect(result.ok).toBe(true);
	if (!result.ok) throw new Error(result.error.reason);
	return { input, result };
}

describe('RFC-4303 Story C rule-index cache', () => {
	test('requires the rules hash, effective URL, and document identity for a hit', () => {
		const cacheResult = createRuleIndexCache({ capacity: 2 });
		expect(cacheResult.ok).toBe(true);
		if (!cacheResult.ok) return;
		const cache = cacheResult.value;
		const documentA = {};
		const documentB = {};
		const hashA = `sha256-${'a'.repeat(64)}`;
		const keyA = cache.computeKey({ rulesHash: hashA, url: { host: 'example.com', path: '/docs' }, document: documentA });
		const keyARepeat = cache.computeKey({ rulesHash: hashA, url: { host: 'example.com', path: '/docs' }, document: documentA });
		const keyDocumentB = cache.computeKey({ rulesHash: hashA, url: { host: 'example.com', path: '/docs' }, document: documentB });
		const keyHashB = cache.computeKey({ rulesHash: `sha256-${'b'.repeat(64)}`, url: { host: 'example.com', path: '/docs' }, document: documentA });
		const keyUrlB = cache.computeKey({ rulesHash: hashA, url: { host: 'example.com', path: '/other' }, document: documentA });
		for (const key of [keyA, keyARepeat, keyDocumentB, keyHashB, keyUrlB]) expect(key.ok).toBe(true);
		if (!keyA.ok || !keyARepeat.ok || !keyDocumentB.ok || !keyHashB.ok || !keyUrlB.ok) return;
		expect(keyA.value.documentId).toBe(keyARepeat.value.documentId);
		expect(keyA.value.documentId).not.toBe(keyDocumentB.value.documentId);

		const { result } = evaluated();
		expect(cache.store(keyA.value, result.value)).toEqual({ ok: true, stored: true });
		expect(cache.lookup(keyA.value).hit).toBe(true);
		expect(cache.lookup(keyDocumentB.value)).toEqual({ hit: false, reason: 'document-changed' });
		expect(cache.lookup(keyHashB.value)).toEqual({ hit: false, reason: 'rules-hash-changed' });
		expect(cache.lookup(keyUrlB.value)).toEqual({ hit: false, reason: 'url-changed' });
	});

	test('defensively clones and freezes cached evaluations, with bounded eviction and invalidation', () => {
		const cacheResult = createRuleIndexCache({ capacity: 1 });
		expect(cacheResult.ok).toBe(true);
		if (!cacheResult.ok) return;
		const cache = cacheResult.value;
		const documentA = {};
		const documentB = {};
		const keyA = cache.computeKey({ rulesHash: 'rules-a', url: { host: 'example.com', path: '/' }, document: documentA });
		const keyB = cache.computeKey({ rulesHash: 'rules-b', url: { host: 'example.com', path: '/' }, document: documentB });
		const { result } = evaluated();
		if (!keyA.ok || !keyB.ok || !result.ok) return;
		expect(cache.store(keyA.value, result.value)).toEqual({ ok: true, stored: true });
		const hit = cache.lookup(keyA.value);
		expect(hit.hit).toBe(true);
		if (!hit.hit) return;
		expect(hit.value).not.toBe(result.value);
		expect(Object.isFrozen(hit.value)).toBe(true);
		expect(Object.isFrozen(hit.value.candidates)).toBe(true);
		expect(Object.isFrozen(hit.value.candidates[0]?.rule)).toBe(true);

		expect(cache.store(keyB.value, result.value)).toEqual({ ok: true, stored: true });
		expect(cache.lookup(keyA.value)).toEqual({ hit: false, reason: 'empty' });
		expect(cache.stats()).toMatchObject({ stores: 2, evictions: 1, size: 1, capacity: 1 });
		expect(cache.invalidate(keyB.value)).toEqual({ ok: true, removed: 1 });
		expect(cache.invalidate()).toEqual({ ok: true, removed: 0 });

		const candidate = result.value.candidates[0];
		if (candidate !== undefined) {
			const hostileValue = {
				...result.value,
				candidates: [{ ...candidate, rule: { ...candidate.rule, injected: () => undefined } }],
			};
			expect(cache.store(keyB.value, hostileValue)).toEqual({ ok: false, error: { reason: 'invalid-value' } });
		}
	});

	test('rejects malformed keys and document values without throwing', () => {
		const cacheResult = createRuleIndexCache();
		expect(cacheResult.ok).toBe(true);
		if (!cacheResult.ok) return;
		const cache = cacheResult.value;
		expect(resolveDocumentId(null)).toEqual({ ok: false, error: { reason: 'invalid-document' } });
		expect(cache.computeKey({ rulesHash: '', url: { host: 'example.com', path: '/' }, document: {} })).toEqual({ ok: false, error: { reason: 'invalid-rules-hash', field: 'rulesHash' } });
		expect(cache.computeKey({ rulesHash: 'rules', url: { host: 'example.com', path: 'docs' }, document: {} })).toEqual({ ok: false, error: { reason: 'invalid-url', field: 'url' } });
		expect(cache.store(null, {})).toEqual({ ok: false, error: { reason: 'invalid-key' } });
		expect(cache.invalidate(null)).toEqual({ ok: false, error: { reason: 'invalid-key' } });

		const hostile = new Proxy({}, {
			get: () => { throw new Error('hostile get'); },
			ownKeys: () => { throw new Error('hostile keys'); },
		});
		expect(() => cache.computeKey(hostile)).not.toThrow();
		expect(cache.computeKey(hostile)).toEqual({ ok: false, error: { reason: 'invalid-input' } });
		expect(() => cache.lookup(hostile)).not.toThrow();
		expect(cache.lookup(hostile)).toEqual({ hit: false, reason: 'empty' });
		expect(() => cache.store(hostile, {})).not.toThrow();
		expect(cache.store(hostile, {})).toEqual({ ok: false, error: { reason: 'invalid-key' } });
		expect(() => cache.invalidate(hostile)).not.toThrow();
		expect(cache.invalidate(hostile)).toEqual({ ok: false, error: { reason: 'invalid-key' } });

		const { result } = evaluated();
		const candidate = result.value.candidates[0];
		if (candidate !== undefined) {
			const throwingRule = {};
			Object.defineProperty(throwingRule, 'id', { enumerable: true, get: () => { throw new Error('hostile getter'); } });
			const hostileValue = { ...result.value, candidates: [{ ...candidate, rule: throwingRule }] };
			expect(() => cache.store({ rulesHash: 'rules', host: 'example.com', path: '/', documentId: 1 }, hostileValue)).not.toThrow();
			expect(cache.store({ rulesHash: 'rules', host: 'example.com', path: '/', documentId: 1 }, hostileValue)).toEqual({ ok: false, error: { reason: 'invalid-value' } });
		}
	});
});

describe('RFC-4303 Story C match explanation', () => {
	test('reports accepted, excluded, and DOM-rejected rules with deterministic evidence', () => {
		const { input, result } = evaluated();
		const explanation = buildMatchExplanations(input, result);
		expect(explanation.ok).toBe(true);
		if (!explanation.ok) return;
		expect(explanation.value.inputCandidateCount).toBe(3);
		expect(explanation.value.finalCandidateCount).toBe(1);
		expect(explanation.value.excludedCount).toBe(1);
		expect(explanation.value.domRejectedCount).toBe(1);
		expect(explanation.value.explanations.map(entry => [entry.ruleId, entry.state, entry.excludedBy])).toEqual([
			['site.accepted', 'accepted', undefined],
			['site.excluded', 'excluded', 'site.accepted'],
			['site.rejected', 'dom-rejected', undefined],
		]);
		const accepted = explanation.value.explanations[0];
		expect(accepted?.domConditions).toContainEqual({ kind: 'dom-required', selector: 'article', matched: true, satisfied: true });
		expect(explanation.value.probe).toEqual(result.value.probe);
		expect(explanation.value.probe).not.toBe(result.value.probe);
		expect(Object.isFrozen(explanation.value.probe)).toBe(true);
		expect(Object.isFrozen(explanation.value)).toBe(true);
		expect(Object.isFrozen(explanation.value.explanations)).toBe(true);
	});

	test('fails closed when an evaluation is tampered with', () => {
		const { input, result } = evaluated();
		if (!result.ok) return;
		const first = result.value.candidates[0];
		if (first === undefined) return;
		const tampered = {
			...result,
			value: {
				...result.value,
				candidates: [{ ...first, score: { ...first.score, url: first.score.url + 1 } }],
			},
		};
		expect(buildMatchExplanations(input, tampered)).toEqual({ ok: false, error: { reason: 'inconsistent-evaluation' } });
	});
});
