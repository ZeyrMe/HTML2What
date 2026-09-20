import { describe, expect, test } from 'vitest';
import { compileRulePackage } from '../../src/rules/compiler/compile';
import type { RuleCompileUnit } from '../../src/rules/compiler/contracts';
import { validateRuleConflicts } from '../../src/rules/compiler/conflicts';

const manifest = {
	id: 'official.rules',
	version: '1.2.3',
	engineRange: '>=0.19.0 <1.0.0',
	files: ['rules/a.json'],
	hash: `sha256-${'a'.repeat(64)}`,
};

function compile(rules: readonly Record<string, unknown>[]): RuleCompileUnit {
	const result = compileRulePackage({ manifest, rules });
	if (!result.ok) throw new Error(result.error.reason);
	return result.value;
}

function rule(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id,
		match: { url: { hostnames: ['example.com'], pathPrefixes: ['/guide'] } },
		selectors: { content: ['article'] },
		...overrides,
	};
}

describe('RFC-4302 Story C conflict and override graph', () => {
	test('reports an explicit override and never relies on input order', () => {
		const first = validateRuleConflicts(compile([
			rule('site.low', { priority: 1 }),
			rule('site.high', { priority: 10, excludes: ['site.low'] }),
		]));
		const second = validateRuleConflicts(compile([
			rule('site.high', { priority: 10, excludes: ['site.low'] }),
			rule('site.low', { priority: 1 }),
		]));

		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value).toEqual(second.value);
		expect(first.value.ok).toBe(true);
		expect(first.value.diagnostics).toContainEqual({
			severity: 'intentional-override',
			reason: 'intentional-override',
			ruleId: 'site.high',
			targetId: 'site.low',
		});
		expect(first.value.diagnostics.some((diagnostic) => diagnostic.reason === 'known-conflict')).toBe(false);
	});

	test('reports competing overlap as a warning without implicit last-wins', () => {
		const result = validateRuleConflicts(compile([
			rule('site.alpha', { priority: 1 }),
			rule('site.beta', { priority: 2 }),
		]));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.ok).toBe(true);
		expect(result.value.warningCount).toBe(1);
		expect(result.value.diagnostics[0]).toEqual({
			severity: 'warning',
			reason: 'known-conflict',
			ruleId: 'site.alpha',
			targetId: 'site.beta',
		});
	});

	test('fails closed for unknown exclusions and normalizes every cycle edge', () => {
		const unknown = validateRuleConflicts(compile([rule('site.alpha', { excludes: ['site.missing'] })]));
		expect(unknown.ok).toBe(true);
		if (unknown.ok) {
			expect(unknown.value.ok).toBe(false);
			expect(unknown.value.diagnostics).toContainEqual({
				severity: 'fatal',
				reason: 'unknown-exclude-target',
				ruleId: 'site.alpha',
				targetId: 'site.missing',
			});
		}

		const cycle = validateRuleConflicts(compile([
			rule('site.c', { excludes: ['site.a'] }),
			rule('site.a', { excludes: ['site.b'] }),
			rule('site.b', { excludes: ['site.c'] }),
		]));
		expect(cycle.ok).toBe(true);
		if (!cycle.ok) return;
		expect(cycle.value.ok).toBe(false);
		expect(cycle.value.diagnostics).toContainEqual({
			severity: 'fatal',
			reason: 'exclusion-cycle',
			ruleId: 'site.a',
			cycle: ['site.a', 'site.b', 'site.c', 'site.a'],
		});
		expect(cycle.value.overrideCount).toBe(0);
	});

	test('reports a higher-priority subsuming exclusion as unreachable', () => {
		const result = validateRuleConflicts(compile([
			rule('site.narrow', { priority: 1, match: { url: { hostnames: ['example.com'], pathPrefixes: ['/guide/deep'] } } }),
			rule('site.broad', { priority: 5, excludes: ['site.narrow'] }),
		]));

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.diagnostics).toContainEqual({
			severity: 'warning',
			reason: 'unreachable-rule',
			ruleId: 'site.narrow',
			targetId: 'site.broad',
		});
	});

	test('rejects duplicate/corrupted unit entries and hostile input', () => {
		const unit = compile([rule('site.alpha')]);
		const duplicate = {
			...unit,
			rules: [unit.rules[0], unit.rules[0]],
		};
		const duplicateResult = validateRuleConflicts(duplicate);
		expect(duplicateResult.ok).toBe(true);
		if (duplicateResult.ok) {
			expect(duplicateResult.value.ok).toBe(false);
			expect(duplicateResult.value.diagnostics).toContainEqual({
				severity: 'fatal',
				reason: 'duplicate-rule-id',
				ruleId: 'site.alpha',
			});
		}

		const hostile = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		expect(() => validateRuleConflicts(hostile)).not.toThrow();
		expect(validateRuleConflicts(hostile).ok).toBe(false);
	});
});
