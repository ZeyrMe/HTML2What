import { describe, expect, test } from 'vitest';
import { parseUrlQuery } from '../../src/rules/runtime/parse-url';
import { buildUrlRuleIndex, buildUrlRuleIndexFromUnit } from '../../src/rules/runtime/url-index';
import { compileRulePackage } from '../../src/rules/compiler/compile';
import { CURRENT_COMPATIBILITY_MANIFEST } from '../../src/compatibility';

function rule(id: string, match: Record<string, unknown>, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, match, ...overrides };
}

describe('RFC-4303 Story A URL candidate index', () => {
	test('parses structured URLs without host globals', () => {
		const parsed = parseUrlQuery('HTTPS://User:pass@WWW.Example.com:443/docs/read?x=1#part');
		expect(parsed).toEqual({ ok: true, value: { host: 'www.example.com', path: '/docs/read' } });
		if (parsed.ok) {
			expect(Object.isFrozen(parsed.value)).toBe(true);
		}
		const idn = parseUrlQuery('https://BÜCHER.Example/');
		expect(idn).toEqual({ ok: true, value: { host: 'bücher.example', path: '/' } });
		const ipv6 = parseUrlQuery('https://[2001:db8::1]/docs');
		expect(ipv6).toEqual({ ok: true, value: { host: '2001:db8::1', path: '/docs' } });
		for (const input of ['', 'example.com/a', 'https://', 'https://host:bad/', 'https://host/a b', 'https://[bad]/']) {
			expect(parseUrlQuery(input).ok).toBe(false);
		}
	});

	test('matches exact hosts, suffix hosts, path boundaries, and DOM-only rules', () => {
		const result = buildUrlRuleIndex([
			rule('site.exact', { url: { hostnames: ['www.example.com'] } }),
			rule('site.suffix', { url: { hostnames: ['*.example.com'] } }),
			rule('site.path', { url: { pathPrefixes: ['/docs'] } }),
			rule('site.dom', { dom: { requiredSelectors: ['article'] } }),
		]);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		const candidates = result.value.query({ host: 'www.example.com', path: '/docs/read' });
		expect(candidates.map((candidate) => candidate.rule.id)).toEqual([
			'site.dom',
			'site.exact',
			'site.path',
			'site.suffix',
		]);
		const exact = candidates.find((candidate) => candidate.rule.id === 'site.exact');
		expect(exact?.evidence).toContainEqual({ kind: 'hostname-exact', value: 'www.example.com' });
		const suffix = candidates.find((candidate) => candidate.rule.id === 'site.suffix');
		expect(suffix?.evidence).toContainEqual({ kind: 'hostname-suffix', value: '*.example.com' });
		const path = candidates.find((candidate) => candidate.rule.id === 'site.path');
		expect(path?.evidence).toContainEqual({ kind: 'path-prefix', value: '/docs' });
		const dom = candidates.find((candidate) => candidate.rule.id === 'site.dom');
		expect(dom?.evidence).toContainEqual({ kind: 'url-any', value: '' });

		expect(result.value.query({ host: 'notexample.com', path: '/docsx' }).map((candidate) => candidate.rule.id)).toEqual(['site.dom']);
		expect(result.value.query({ host: 'api.example.com', path: '/other' }).map((candidate) => candidate.rule.id)).toEqual(['site.dom', 'site.suffix']);
	});

	test('keeps tie-break and evidence stable regardless of rule input order', () => {
		const rules = [
			rule('site.zeta', { url: { hostnames: ['example.com'], pathPrefixes: ['/docs'] } }, { priority: 4 }),
			rule('site.alpha', { url: { hostnames: ['example.com'], pathPrefixes: ['/docs'] } }, { priority: 4 }),
		];
		const first = buildUrlRuleIndex(rules);
		const second = buildUrlRuleIndex([...rules].reverse());
		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		const firstCandidates = first.value.query({ host: 'example.com', path: '/docs' });
		const secondCandidates = second.value.query({ host: 'example.com', path: '/docs' });
		expect(firstCandidates.map((candidate) => candidate.rule.id)).toEqual(['site.alpha', 'site.zeta']);
		expect(firstCandidates).toEqual(secondCandidates);
		expect(Object.isFrozen(first.value)).toBe(true);
		expect(Object.isFrozen(firstCandidates)).toBe(true);
	});

	test('rejects unsafe patterns, malformed rules, and duplicates', () => {
		for (const input of [
			[rule('site.bad', { url: { hostnames: ['a*.example.com'] } })],
			[rule('site.bad', { url: { hostnames: ['*.'] } })],
			[rule('site.bad', { url: { pathPrefixes: ['docs'] } })],
			[rule('site.bad', { url: { pathPrefixes: ['/docs?x'] } })],
			[rule('site.bad', {})],
			[rule('invalid', { url: { hostnames: ['example.com'] } })],
			[rule('site.bad', { url: { hostnames: ['example.com'] } }), rule('site.bad', { url: { hostnames: ['example.com'] } })],
			[rule('site.bad', { url: { hostnames: ['example.com'] } }, { priority: Number.NaN })],
			[rule('site.bad', { url: { hostnames: ['example.com'] } }, { callback: () => undefined })],
		]) {
			expect(buildUrlRuleIndex(input).ok).toBe(false);
		}
	});

	test('accepts compiled units and rebuilds rule data without caller references', () => {
		const compiled = compileRulePackage({
			manifest: {
				id: 'official.rules',
				version: '1.0.0',
				engineRange: '>=0.19.0',
				files: ['rules/a.json'],
				hash: `sha256-${'a'.repeat(64)}`,
			},
			rules: [rule('site.article', { url: { hostnames: ['example.com'] } })],
		});
		expect(compiled.ok).toBe(true);
		if (!compiled.ok) return;
		const result = buildUrlRuleIndexFromUnit(compiled.value);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.size).toBe(1);
		expect(result.value.query({ host: 'example.com', path: '/' })[0]?.hash).toMatch(/^sha256-[0-9a-f]{64}$/);
	});

	test('rejects compiled units outside the compatibility ABI window before indexing', () => {
		const compiled = compileRulePackage({
			manifest: {
				id: 'official.rules',
				version: '1.0.0',
				engineRange: '>=0.19.0',
				files: ['rules/a.json'],
				hash: `sha256-${'a'.repeat(64)}`,
			},
			rules: [rule('site.article', { url: { hostnames: ['example.com'] } })],
		});
		expect(compiled.ok).toBe(true);
		if (!compiled.ok) return;
		const result = buildUrlRuleIndexFromUnit(compiled.value, {
			...CURRENT_COMPATIBILITY_MANIFEST,
			ruleCompilerAbi: CURRENT_COMPATIBILITY_MANIFEST.ruleCompilerAbi + 1,
		});
		expect(result).toEqual({ ok: false, error: { reason: 'abi-mismatch', field: 'compilerAbi/engineAbi' } });
	});
});
