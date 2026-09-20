import { describe, expect, test } from 'vitest';
import { compileRulePackage } from '../../src/rules/compiler/compile';
import {
	COMPILER_ABI_VERSION,
	ENGINE_ABI_VERSION,
} from '../../src/rules/compiler/contracts';

const manifest = {
	id: 'official.rules',
	version: '1.2.3',
	engineRange: '>=0.19.0 <1.0.0',
	files: ['rules/a.json', 'rules/b.json'],
	hash: `sha256-${'a'.repeat(64)}`,
};

const ruleA = {
	id: 'site.alpha',
	match: { url: { hostnames: ['example.com'] } },
	selectors: { content: ['article'] },
};

const ruleB = {
	id: 'site.beta',
	match: { dom: { requiredSelectors: ['main'] } },
	priority: 4,
};

describe('RFC-4302 Story A canonical compile unit', () => {
	test('sorts rules by id and makes package rule order hash-independent', () => {
		const first = compileRulePackage({ manifest, rules: [ruleB, ruleA] });
		const second = compileRulePackage({ manifest, rules: [ruleA, ruleB] });

		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value.rules.map((entry) => entry.rule.id)).toEqual(['site.alpha', 'site.beta']);
		expect(first.value.hash).toBe(second.value.hash);
		expect(first.value).toEqual(second.value);
		expect(first.value.compilerAbi).toBe(COMPILER_ABI_VERSION);
		expect(first.value.engineAbi).toBe(ENGINE_ABI_VERSION);
	});

	test('changes the content hash when rule semantics change', () => {
		const baseline = compileRulePackage({ manifest, rules: [ruleA] });
		const changed = compileRulePackage({
			manifest,
			rules: [{ ...ruleA, selectors: { content: ['section'] } }],
		});

		expect(baseline.ok && changed.ok).toBe(true);
		if (!baseline.ok || !changed.ok) return;
		expect(baseline.value.hash).not.toBe(changed.value.hash);
		expect(baseline.value.rules[0]?.hash).not.toBe(changed.value.rules[0]?.hash);
	});

	test('rejects duplicate rule IDs explicitly instead of applying last-wins', () => {
		const result = compileRulePackage({ manifest, rules: [ruleA, { ...ruleA, priority: 9 }] });

		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('duplicate-rule-id');
			expect(result.error.id).toBe('site.alpha');
			expect(result.error.index).toBe(1);
			expect(result.error.field).toBe('rules[1].id');
			expect(Object.isFrozen(result.error)).toBe(true);
		}
	});

	test('re-validates the envelope and rejects unknown or non-data input', () => {
		const cases: unknown[] = [
			{ manifest, rules: [ruleA], extra: true },
			{ manifest: { ...manifest, handlerUrl: 'https://example.test' }, rules: [ruleA] },
			{ manifest, rules: [() => undefined] },
			{ manifest, rules: [{ ...ruleA, selectorFn: () => undefined }] },
			{ manifest, rules: 'rules.json' },
			{ rules: [ruleA] },
		];

		for (const input of cases) expect(compileRulePackage(input).ok).toBe(false);
	});

	test('deep-freezes the compile unit and stays total for hostile input', () => {
		const result = compileRulePackage({ manifest, rules: [ruleA] });
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(Object.isFrozen(result.value)).toBe(true);
			expect(Object.isFrozen(result.value.engineRange)).toBe(true);
			expect(Object.isFrozen(result.value.rules)).toBe(true);
			expect(Object.isFrozen(result.value.rules[0])).toBe(true);
			expect(Object.isFrozen(result.value.rules[0]?.rule)).toBe(true);
		}

		const hostile = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		expect(() => compileRulePackage(hostile)).not.toThrow();
		expect(compileRulePackage(hostile).ok).toBe(false);
	});
});
