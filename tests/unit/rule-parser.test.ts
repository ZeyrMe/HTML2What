import { describe, expect, test } from 'vitest';
import {
	hashPackageManifest,
	hashRuleDefinition,
	serializePackageManifest,
	serializeRuleDefinition,
} from '../../src/rules/schema/canonical';
import { parseManifest, parseRule } from '../../src/rules/schema/parse';
import { sha256Hex } from '../../src/rules/schema/hash';

const manifestHash = `sha256-${'a'.repeat(64)}`;

describe('RFC-4301 Story C parser and canonical serialization', () => {
	test('parses a rule from JSON and round-trips its canonical form', () => {
		const parsed = parseRule(JSON.stringify({
			priority: 5,
			match: { url: { pathPrefixes: ['/guide'], hostnames: ['example.com'] } },
			id: 'site.article',
			selectors: { removePartial: ['.ad'], content: ['article'] },
		}));

		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const canonical = serializeRuleDefinition(parsed.value);
		expect(canonical).toBe(
			'{"id":"site.article","match":{"url":{"hostnames":["example.com"],"pathPrefixes":["/guide"]}},"selectors":{"content":["article"],"removePartial":[".ad"]},"priority":5}'
		);
		const reparsed = parseRule(canonical);
		expect(reparsed.ok).toBe(true);
		if (!reparsed.ok) return;
		expect(serializeRuleDefinition(reparsed.value)).toBe(canonical);
		expect(Object.isFrozen(reparsed.value)).toBe(true);
	});

	test('canonicalizes semantically equal key orders to the same bytes and hash', () => {
		const first = parseRule({
			id: 'site.article',
			match: { url: { hostnames: ['example.com'], pathPrefixes: ['/guide'] } },
			handler: {
				id: 'site.normalize',
				version: '1.0.0',
				params: { zeta: true, alpha: 'x', count: 2 },
			},
		});
		const second = parseRule({
			handler: {
				version: '1.0.0',
				params: { count: 2, alpha: 'x', zeta: true },
				id: 'site.normalize',
			},
			match: { url: { pathPrefixes: ['/guide'], hostnames: ['example.com'] } },
			id: 'site.article',
		});

		expect(first.ok && second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		expect(serializeRuleDefinition(first.value)).toBe(serializeRuleDefinition(second.value));
		expect(hashRuleDefinition(first.value)).toBe(hashRuleDefinition(second.value));
	});

	test('parses manifests and emits a stable, re-parseable canonical form', () => {
		const parsed = parseManifest(JSON.stringify({
			hash: manifestHash,
			files: ['rules/b.json', 'rules/a.json'],
			engineRange: '>=0.19.0 <1.0.0',
			version: '1.2.3',
			id: 'official.rules',
		}));

		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const canonical = serializePackageManifest(parsed.value);
		expect(canonical).toBe(
			`{"id":"official.rules","version":"1.2.3","engineRange":">=0.19.0 <1.0.0","files":["rules/b.json","rules/a.json"],"hash":"${manifestHash}"}`
		);
		const reparsed = parseManifest(canonical);
		expect(reparsed.ok).toBe(true);
		if (!reparsed.ok) return;
		expect(serializePackageManifest(reparsed.value)).toBe(canonical);
		expect(hashPackageManifest(parsed.value)).toMatch(/^sha256-[0-9a-f]{64}$/);
	});

	test('uses known SHA-256 vectors and hashes canonical values deterministically', () => {
		expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
		expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		expect(sha256Hex('The quick brown fox jumps over the lazy dog')).toBe('d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');

		const rule = parseRule('{"id":"site.article","match":{"url":{"hostnames":["example.com"]}}}');
		expect(rule.ok).toBe(true);
		if (!rule.ok) return;
		expect(hashRuleDefinition(rule.value)).toBe('sha256-e1bd2a0a12b3f7789836dc35b6e19521e55b6ca2c134837209a9157cb881d886');
	});

	test('rejects malformed JSON and hostile values without throwing', () => {
		for (const input of ['{', '[]', 'null', '1', '{"id":"site.article",}']) {
			const result = parseRule(input);
			expect(result.ok).toBe(false);
			if (result.ok) continue;
			expect(Object.isFrozen(result.error)).toBe(true);
		}
		const hostile = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		expect(() => parseRule(hostile)).not.toThrow();
		expect(() => parseManifest(hostile)).not.toThrow();
		expect(parseRule(hostile).ok).toBe(false);
		expect(parseManifest(hostile).ok).toBe(false);
		for (const input of [
			'{"id":"site.article","match":{"url":{"hostnames":["example.com"]}},"__proto__":{}}',
			'{"id":"site.article","match":{"url":{"hostnames":["example.com"]}},"handlerUrl":"https://example.test"}',
		]) {
			expect(parseRule(input).ok).toBe(false);
		}
	});
});
