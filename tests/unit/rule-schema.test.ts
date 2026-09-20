import { describe, expect, test } from 'vitest';
import { createRuleDefinition } from '../../src/rules/schema/validate';

describe('RFC-4301 Story A rule definition schema', () => {
	test('constructs the minimal rule and freezes its data', () => {
		const result = createRuleDefinition({
			id: 'site.article',
			match: { url: { hostnames: ['example.com'] } },
		});

		expect(result).toEqual({
			ok: true,
			value: {
				id: 'site.article',
				match: { url: { hostnames: ['example.com'] } },
			},
		});
		if (!result.ok) return;
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.match)).toBe(true);
		expect(Object.isFrozen(result.value.match.url)).toBe(true);
		expect(Object.isFrozen(result.value.match.url?.hostnames)).toBe(true);
	});

	test('accepts all declared rule fields with URL and DOM axes', () => {
		const result = createRuleDefinition({
			id: 'docs.article',
			match: {
				url: { hostnames: ['docs.example.com'], pathPrefixes: ['/guide'] },
				dom: { requiredSelectors: ['article'], forbiddenSelectors: ['.paywall'] },
			},
			selectors: {
				content: ['article'],
				removeExact: ['.ads'],
				removePartial: ['[data-sponsored]'],
			},
			handler: {
				id: 'site.normalize',
				version: '2.1.0',
				params: { mode: 'reader', limit: 3, enabled: true },
			},
			priority: 10,
			excludes: ['site.legacy'],
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value).toEqual({
			id: 'docs.article',
			match: {
				url: { hostnames: ['docs.example.com'], pathPrefixes: ['/guide'] },
				dom: { requiredSelectors: ['article'], forbiddenSelectors: ['.paywall'] },
			},
			selectors: {
				content: ['article'],
				removeExact: ['.ads'],
				removePartial: ['[data-sponsored]'],
			},
			handler: {
				id: 'site.normalize',
				version: '2.1.0',
				params: { mode: 'reader', limit: 3, enabled: true },
			},
			priority: 10,
			excludes: ['site.legacy'],
		});
		expect(Object.isFrozen(result.value.selectors)).toBe(true);
		expect(Object.isFrozen(result.value.handler)).toBe(true);
		expect(Object.isFrozen(result.value.handler?.params)).toBe(true);
		expect(Object.isFrozen(result.value.excludes)).toBe(true);
	});

	test('rejects executable values, invalid selector shapes, and undeclared fields', () => {
		const cases: unknown[] = [
			{ id: 'site.article', match: { url: { hostnames: ['example.com'] } }, extra: true },
			{ id: 'site.article', level: 'site', match: { url: { hostnames: ['example.com'] } } },
			{ id: 'site.article', match: { url: { hostnames: ['example.com'], extra: true } } },
			{ id: 'site.article', match: { url: { hostnames: ['example.com'] } }, selectors: { content: ['article'], unknown: [] } },
			{ id: 'site.article', match: { url: { hostnames: ['example.com'] } }, selectors: { content: [() => 'article'] } },
			{ id: 'site.article', match: { url: { hostnames: ['example.com'] } }, handler: { id: 'site.handler', version: '1', params: { callback: () => undefined } } },
		];

		for (const input of cases) {
			const result = createRuleDefinition(input);
			expect(result.ok).toBe(false);
		}
	});

	test('rejects missing, empty, and malformed match axes', () => {
		const cases: Array<{ input: unknown; reason: string }> = [
			{ input: { id: 'site.article' }, reason: 'missing-match' },
			{ input: { id: 'site.article', match: {} }, reason: 'empty-match' },
			{ input: { id: 'site.article', match: { url: {} } }, reason: 'empty-match' },
			{ input: { id: 'site.article', match: { dom: {} } }, reason: 'empty-match' },
			{ input: { id: 'site.article', match: { url: { pathPrefixes: ['guide'] } } }, reason: 'invalid-path-prefix' },
			{ input: { id: 'site.article', match: { url: { hostnames: [''] } } }, reason: 'not-a-string-list' },
		];

		for (const { input, reason } of cases) {
			const result = createRuleDefinition(input);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.reason).toBe(reason);
		}
	});

	test('rejects malformed IDs, priority, handler fields, and params', () => {
		const base = { match: { url: { hostnames: ['example.com'] } } };
		const cases: unknown[] = [
			{ ...base, id: 'invalid' },
			{ ...base, id: 'site.article', priority: 1.5 },
			{ ...base, id: 'site.article', priority: Number.NaN },
			{ ...base, id: 'site.article', handler: { id: '', version: '1' } },
			{ ...base, id: 'site.article', handler: { id: 'site.handler', version: '' } },
			{ ...base, id: 'site.article', handler: { id: 'site.handler', version: '1', params: { value: {} } } },
		];

		for (const input of cases) expect(createRuleDefinition(input).ok).toBe(false);
	});

	test('keeps params data-only without allowing prototype pollution', () => {
		const params = JSON.parse('{"__proto__":"literal","constructor":"value"}') as unknown;
		const result = createRuleDefinition({
			id: 'site.article',
			match: { url: { hostnames: ['example.com'] } },
			handler: { id: 'site.handler', version: '1', params },
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const output = result.value.handler?.params;
		expect(output && Object.prototype.hasOwnProperty.call(output, '__proto__')).toBe(true);
		expect(output && Object.getPrototypeOf(output)).toBe(Object.prototype);
		expect(output?.['__proto__']).toBe('literal');
	});

	test('is total for hostile proxies', () => {
		const hostileKeys = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		const hostileGet = new Proxy({ id: 'site.article', match: { url: { hostnames: ['example.com'] } } }, {
			get: () => { throw new Error('hostile getter'); },
		});

		expect(() => createRuleDefinition(hostileKeys)).not.toThrow();
		expect(() => createRuleDefinition(hostileGet)).not.toThrow();
		expect(createRuleDefinition(hostileKeys).ok).toBe(false);
		expect(createRuleDefinition(hostileGet).ok).toBe(false);
	});
});
