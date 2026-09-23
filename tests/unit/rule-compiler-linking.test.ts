import { describe, expect, test } from 'vitest';
import { linkRulePackage, createHandlerRegistryManifest } from '../../src/rules/compiler/link';
import { CURRENT_COMPATIBILITY_MANIFEST } from '../../src/compatibility';
import { parseSelector } from '../../src/rules/compiler/selector-parser';
import { compareSemver, parseSemverVersion, satisfiesCaret } from '../../src/rules/compiler/semver';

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
				enabled: { type: 'boolean' },
			},
			dependencies: [],
		},
		{
			id: 'site.recover',
			version: '1.0.0',
			stage: 'recover',
			dependencies: [],
		},
	],
};

function packageWithRule(rule: Record<string, unknown>): Record<string, unknown> {
	return { manifest, rules: [rule] };
}

describe('RFC-4302 Story B selector and handler linking', () => {
	test('parses the supported selector subset into frozen structure', () => {
		const result = parseSelector('article#main.content[data-kind="post"] > p:first-child, aside');

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.selectors).toHaveLength(2);
		expect(result.value.selectors[0]?.parts).toHaveLength(2);
		expect(result.value.selectors[0]?.parts[1]?.combinator).toBe('child');
		expect(result.value.selectors[0]?.parts[0]?.compound.ids).toEqual(['main']);
		expect(result.value.selectors[0]?.parts[0]?.compound.classes).toEqual(['content']);
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.selectors)).toBe(true);
	});

	test('rejects selector syntax outside the closed parser subset', () => {
		for (const selector of ['', '   ', 'article >', '> article', 'article,,aside', 'article::before', 'article:has(p)', 'article\\.post', '[data-kind', 'article|aside']) {
			const result = parseSelector(selector);
			expect(result.ok).toBe(false);
		}
		const hostile = new Proxy({}, { get: () => { throw new Error('hostile getter'); } });
		expect(() => parseSelector(hostile)).not.toThrow();
		expect(parseSelector(hostile).ok).toBe(false);
	});

	test('links selectors and handler params without instantiating implementations', () => {
		const result = linkRulePackage(
			packageWithRule({
				id: 'site.article',
				match: { dom: { requiredSelectors: ['main > article'] } },
				selectors: { content: ['article.post'], removeExact: ['.ad'] },
				handler: {
					id: 'site.normalize',
					version: '1.0.0',
					params: { mode: 'reader', enabled: true },
				},
			}),
			registry
		);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const rule = result.value.linkedRules[0];
		expect(rule?.selectors.content).toHaveLength(1);
		expect(rule?.selectors.removeExact).toHaveLength(1);
		expect(rule?.selectors['match.dom.requiredSelectors']).toHaveLength(1);
		expect(rule?.handler).toEqual({
			handlerId: 'site.normalize',
			handlerVersion: '1.2.0',
			stage: 'normalize',
			params: { mode: 'reader', enabled: true },
		});
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.linkedRules)).toBe(true);
		expect(Object.isFrozen(rule?.handler)).toBe(true);
	});

	test('rejects dangling, incompatible, and malformed handlers or params', () => {
		const cases: Array<{ rule: Record<string, unknown>; reason: string }> = [
			{
				rule: { id: 'site.article', match: { url: { hostnames: ['example.com'] } }, handler: { id: 'site.missing', version: '1.0.0' } },
				reason: 'unknown-handler',
			},
			{
				rule: { id: 'site.article', match: { url: { hostnames: ['example.com'] } }, handler: { id: 'site.normalize', version: '2.0.0' } },
				reason: 'handler-version-incompatible',
			},
			{
				rule: { id: 'site.article', match: { url: { hostnames: ['example.com'] } }, handler: { id: 'site.normalize', version: '1.0.0', params: {} } },
				reason: 'handler-params-rejected',
			},
			{
				rule: { id: 'site.article', match: { url: { hostnames: ['example.com'] } }, selectors: { content: [':not(article)'] } },
				reason: 'invalid-selector',
			},
		];
		for (const { rule, reason } of cases) {
			const result = linkRulePackage(packageWithRule(rule), registry);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason).toBe(reason);
		}
	});

	test('applies the compatibility gate to every rule-package ABI dimension', () => {
		const packageInput = packageWithRule({
			id: 'site.article',
			match: { url: { hostnames: ['example.com'] } }
		});
		const cases = [
			{ field: 'handlerAbi' as const, expected: 'handlerAbi' },
			{ field: 'ruleCompilerAbi' as const, expected: 'compilerAbi/engineAbi' },
			{ field: 'ruleEngineAbi' as const, expected: 'compilerAbi/engineAbi' }
		];

		for (const { field, expected } of cases) {
			const manifest = {
				...CURRENT_COMPATIBILITY_MANIFEST,
				[field]: CURRENT_COMPATIBILITY_MANIFEST[field] + 1
			};
			const result = linkRulePackage(packageInput, registry, manifest);
			expect(result).toEqual({
				ok: false,
				error: { reason: 'abi-mismatch', field: expected }
			});
		}
	});

	test('validates and canonically orders the handler registry manifest', () => {
		const result = createHandlerRegistryManifest({
			handlers: [registry.handlers[1], registry.handlers[0]],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.handlers.map((entry) => entry.id)).toEqual(['site.normalize', 'site.recover']);
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.handlers)).toBe(true);

		for (const input of [
			{ handlers: [{ ...registry.handlers[0], extra: true }] },
			{ handlers: [{ ...registry.handlers[0], run: () => undefined }] },
			{ handlers: [{ ...registry.handlers[0], dependencies: ['site.missing'] }] },
			{ handlers: [registry.handlers[0], registry.handlers[0]] },
		]) {
			expect(createHandlerRegistryManifest(input).ok).toBe(false);
		}
	});

	test('implements strict SemVer ordering and caret compatibility', () => {
		const release = parseSemverVersion('1.2.3');
		const prerelease = parseSemverVersion('1.2.3-rc.1');
		const compatible = parseSemverVersion('1.9.0');
		const nextMajor = parseSemverVersion('2.0.0');
		expect(release && prerelease && compatible && nextMajor).toBeTruthy();
		if (!release || !prerelease || !compatible || !nextMajor) return;
		expect(compareSemver(prerelease, release)).toBeLessThan(0);
		expect(satisfiesCaret(release, compatible)).toBe(true);
		expect(satisfiesCaret(release, nextMajor)).toBe(false);
		expect(parseSemverVersion('1.2.3+build')).toBeUndefined();
	});

	test('rejects dependency cycles with a normalized cycle path (RFC-4202)', () => {
		const cyclic = {
			handlers: [
				{ id: 'site.recover', version: '1.0.0', stage: 'recover', dependencies: ['site.normalize'] },
				{ id: 'site.normalize', version: '1.2.0', stage: 'normalize', dependencies: ['site.recover'] },
			],
		};
		const result = createHandlerRegistryManifest(cyclic);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error.reason).toBe('dependency-cycle');
		expect(result.error.cycle).toEqual(['site.normalize', 'site.recover', 'site.normalize']);
		expect(Object.isFrozen(result.error.cycle)).toBe(true);

		// Self-dependency resolves to a known id, so only the cycle check catches it.
		const selfDep = {
			handlers: [
				{ id: 'site.recover', version: '1.0.0', stage: 'recover', dependencies: ['site.recover'] },
			],
		};
		const selfResult = createHandlerRegistryManifest(selfDep);
		expect(selfResult.ok).toBe(false);
		if (selfResult.ok) return;
		expect(selfResult.error.reason).toBe('dependency-cycle');
		expect(selfResult.error.cycle).toEqual(['site.recover', 'site.recover']);

		// Linking propagates the cycle as a registry rejection.
		const linked = linkRulePackage(packageWithRule({
			id: 'site.article',
			match: { dom: { requiredSelectors: ['article'] } },
		}), cyclic);
		expect(linked.ok).toBe(false);
		if (linked.ok) return;
		expect(linked.error.reason).toBe('registry-rejected');
		expect(linked.error.cause?.reason).toBe('dependency-cycle');
	});

	test('accepts acyclic dependency chains and diamonds (RFC-4202)', () => {
		const chain = {
			handlers: [
				{ id: 'site.c', version: '1.0.0', dependencies: ['site.b', 'site.a'] },
				{ id: 'site.b', version: '1.0.0', dependencies: ['site.a'] },
				{ id: 'site.a', version: '1.0.0' },
			],
		};
		const result = createHandlerRegistryManifest(chain);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.handlers.map((entry) => entry.id)).toEqual(['site.a', 'site.b', 'site.c']);
	});
});
