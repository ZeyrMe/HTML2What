import { describe, expect, test } from 'vitest';
import { loadRulePackage } from '../../src/rules/loader/load-rule-package';
import { createCompatibilityManifest, CURRENT_COMPATIBILITY_MANIFEST } from '../../src/compatibility';

const manifest = {
	id: 'official.rules',
	version: '1.2.3',
	engineRange: '>=0.19.0 <1.0.0',
	files: ['rules/a.json'],
	hash: `sha256-${'a'.repeat(64)}`,
};

const registry = {
	handlers: [
		{
			id: 'site.normalize',
			version: '1.2.0',
			stage: 'normalize',
			paramsSchema: {
				mode: { type: 'string', required: true },
			},
			dependencies: [],
		},
	],
};

const validRule = {
	id: 'site.article',
	match: { url: { hostnames: ['example.com'] } },
	selectors: { content: ['article.post'] },
	handler: { id: 'site.normalize', version: '1.2.0', params: { mode: 'reader' } },
};

const validInput = {
	rulePackage: { manifest, rules: [validRule] },
	registryManifest: registry,
};

/** A manifest identical to the current one except one ABI dimension. */
function manifestWith(override: 'ruleCompilerAbi' | 'ruleEngineAbi' | 'handlerAbi', value: number) {
	const raw = {
		packageVersion: CURRENT_COMPATIBILITY_MANIFEST.packageVersion,
		profileSchema: { ...CURRENT_COMPATIBILITY_MANIFEST.profileSchema },
		handlerAbi: CURRENT_COMPATIBILITY_MANIFEST.handlerAbi,
		ruleCompilerAbi: CURRENT_COMPATIBILITY_MANIFEST.ruleCompilerAbi,
		ruleEngineAbi: CURRENT_COMPATIBILITY_MANIFEST.ruleEngineAbi,
		exporterCapabilityVersion: { ...CURRENT_COMPATIBILITY_MANIFEST.exporterCapabilityVersion },
		[override]: value,
	};
	const parsed = createCompatibilityManifest(raw);
	if (!parsed.ok) throw new Error('test manifest fixture failed to parse');
	return parsed.value;
}

describe('RFC-5303 Story C rule-package loader', () => {
	test('loads a valid package: gate → compile → link → URL index', () => {
		const result = loadRulePackage(validInput);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const rule = result.value.linked.linkedRules[0];
		expect(rule?.rule.id).toBe('site.article');
		expect(rule?.handler?.handlerId).toBe('site.normalize');
		expect(result.value.index.size).toBe(1);
		const candidates = result.value.index.query({ host: 'example.com', path: '/post' });
		expect(candidates).toHaveLength(1);
		expect(candidates[0]?.rule.id).toBe('site.article');
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.linked)).toBe(true);
	});

	test('accepts serialized JSON strings for package and registry', () => {
		const result = loadRulePackage({
			rulePackage: JSON.stringify({ manifest, rules: [validRule] }),
			registryManifest: JSON.stringify(registry),
		});
		expect(result.ok).toBe(true);
	});

	test('rejects hostile loader input without throwing', () => {
		const hostile = [
			null,
			undefined,
			42,
			'string',
			[],
			{},
			{ rulePackage: validInput.rulePackage },
			{ registryManifest: registry },
			{ ...validInput, extra: 'field' },
			new Proxy({}, { get() { throw new Error('hostile getter'); } }),
		];
		for (const input of hostile) {
			const result = loadRulePackage(input);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.reason).toBe('loader-input-invalid');
				expect(Object.isFrozen(result.error)).toBe(true);
			}
		}
	});

	test('rejects malformed JSON strings fail-closed', () => {
		const pkg = loadRulePackage({ rulePackage: '{"manifest":', registryManifest: registry });
		expect(pkg.ok).toBe(false);
		if (!pkg.ok) expect(pkg.error.reason).toBe('package-json-invalid');

		const reg = loadRulePackage({ rulePackage: validInput.rulePackage, registryManifest: 'nope{' });
		expect(reg.ok).toBe(false);
		if (!reg.ok) expect(reg.error.reason).toBe('registry-json-invalid');
	});

	test('rejects malformed packages at the compile boundary', () => {
		const cases: Array<unknown> = [
			{ manifest: 'not-an-object', rules: [] },
			{ manifest, rules: 'not-a-list' },
			{ manifest, rules: [{ id: 'x' }] },
			{ manifest, rules: [validRule, { ...validRule }] },
			{ manifest: { ...manifest, unknownField: 1 }, rules: [validRule] },
		];
		for (const rulePackage of cases) {
			const result = loadRulePackage({ rulePackage, registryManifest: registry });
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason).toBe('compile-rejected');
		}
	});

	test('rejects ABI mismatches with the gate error code before linking', () => {
		for (const [dimension, code] of [
			['ruleCompilerAbi', 'rule-compiler-abi-mismatch'],
			['ruleEngineAbi', 'rule-engine-abi-mismatch'],
		] as const) {
			const manifestForDimension = manifestWith(dimension, CURRENT_COMPATIBILITY_MANIFEST[dimension] + 1);
			const result = loadRulePackage(validInput, manifestForDimension);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.reason).toBe('abi-mismatch');
				expect(result.error.code).toBe(code);
			}
		}
	});

	test('rejects handler ABI mismatches at the loader gate', () => {
		const manifestForHandler = manifestWith(
			'handlerAbi',
			CURRENT_COMPATIBILITY_MANIFEST.handlerAbi + 1,
		);
		const result = loadRulePackage(validInput, manifestForHandler);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('abi-mismatch');
			expect(result.error.code).toBe('handler-abi-mismatch');
		}
	});

	test('rejects unknown handlers fail-closed', () => {
		const result = loadRulePackage({
			rulePackage: {
				manifest,
				rules: [{ ...validRule, handler: { id: 'site.missing', version: '1.0.0' } }],
			},
			registryManifest: registry,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('link-rejected');
			expect(result.error.cause?.reason).toBe('unknown-handler');
		}
	});

	test('rejects registry dependency cycles fail-closed', () => {
		const cyclic = {
			handlers: [
				{ id: 'site.a', version: '1.0.0', dependencies: ['site.b'] },
				{ id: 'site.b', version: '1.0.0', dependencies: ['site.a'] },
			],
		};
		const result = loadRulePackage({
			rulePackage: {
				manifest,
				rules: [{ ...validRule, handler: { id: 'site.a', version: '1.0.0' } }],
			},
			registryManifest: cyclic,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('link-rejected');
			expect(result.error.cause?.reason).toBe('registry-rejected');
			if (result.error.cause?.reason === 'registry-rejected') {
				expect(result.error.cause.cause?.reason).toBe('dependency-cycle');
			}
		}
	});

	test('rejects invalid selectors at the link boundary', () => {
		const result = loadRulePackage({
			rulePackage: {
				manifest,
				rules: [{ ...validRule, selectors: { content: ['article:has(p)'] } }],
			},
			registryManifest: registry,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error.reason).toBe('link-rejected');
			expect(result.error.cause?.reason).toBe('invalid-selector');
		}
	});

	test('loader results are deterministic for identical input', () => {
		const first = loadRulePackage(validInput);
		const second = loadRulePackage(validInput);
		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(first.value.linked.hash).toBe(second.value.linked.hash);
		expect(first.value.linked.registry).toEqual(second.value.linked.registry);
	});
});
