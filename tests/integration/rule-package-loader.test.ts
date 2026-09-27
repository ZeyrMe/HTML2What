import { describe, expect, test } from 'vitest';
// Import through the real contract owner: the rules loader module that
// `loadRulePackage` lives in (RFC-7101 removed the duplicate `src/public`
// surface; the rule loader is not part of the package entries).
import { loadRulePackage } from '../../src/rules/loader/load-rule-package';
import type { LoadRulePackageResult } from '../../src/rules/loader/contracts';

const manifest = {
	id: 'official.rules',
	version: '1.2.3',
	engineRange: '>=0.19.0 <1.0.0',
	files: ['rules/a.json'],
	hash: `sha256-${'b'.repeat(64)}`,
};

const registry = {
	handlers: [
		{ id: 'site.normalize', version: '1.0.0', stage: 'normalize', dependencies: [] },
	],
};

const rule = {
	id: 'site.article',
	match: { url: { hostnames: ['*.example.com'], pathPrefixes: ['/docs/'] } },
	selectors: { content: ['article.post'] },
	handler: { id: 'site.normalize', version: '1.0.0' },
};

describe('RFC-5303 Story C external rule-package loader (public entry integration)', () => {
	test('the public API exposes loadRulePackage as a function', () => {
		expect(typeof loadRulePackage).toBe('function');
	});

	test('loads a serialized external package end to end and answers URL queries', () => {
		const result: LoadRulePackageResult = loadRulePackage({
			rulePackage: JSON.stringify({ manifest, rules: [rule] }),
			registryManifest: JSON.stringify(registry),
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.linked.packageId).toBe('official.rules');
		expect(result.value.index.size).toBe(1);

		const hit = result.value.index.query({ host: 'docs.example.com', path: '/docs/guide' });
		expect(hit).toHaveLength(1);
		expect(hit[0]?.evidence.some((entry) => entry.kind === 'hostname-suffix')).toBe(true);
		expect(hit[0]?.evidence.some((entry) => entry.kind === 'path-prefix')).toBe(true);

		const miss = result.value.index.query({ host: 'other.org', path: '/' });
		expect(miss).toHaveLength(0);
	});

	test('a hostile serialized package never reaches the runtime', () => {
		const hostile = [
			{ manifest, rules: [rule], injected: '<script>alert(1)</script>' },
			{ manifest: { ...manifest, files: ['../escape.json' ] }, rules: [rule] },
			{ manifest, rules: [{ ...rule, handler: { id: 'site.evil', version: '9.9.9' } }] },
		];
		for (const rulePackage of hostile) {
			const result = loadRulePackage({ rulePackage: JSON.stringify(rulePackage), registryManifest: registry });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason.length).toBeGreaterThan(0);
		}
	});

	test('failures are frozen plain data with stable reasons', () => {
		const result = loadRulePackage(null);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('loader-input-invalid');
			expect(Object.isFrozen(result.error)).toBe(true);
		}
	});
});
