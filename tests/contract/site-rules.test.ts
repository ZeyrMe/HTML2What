import { describe, expect, test, vi } from 'vitest';
import { read, exportDocument, type SiteRule } from '../../src/node';
import { read as browserRead } from '../../src/browser';
import { validateSiteRules } from '../../src/rules/validate';
import { resolveSiteRules } from '../../src/rules/match';
import { parseDocument } from '../helpers';

const url = 'https://example.test/posts/one';
const text = 'Selected text with enough detail to remain the article content. '.repeat(30);
const html = `<html><head><title>Rules</title></head><body><article id="other"><p>Other article</p></article><section id="chosen"><p>${text}</p><p class="promotion">Promotion should disappear.</p><pre><code>const answer = 42;</code></pre></section></body></html>`;
const rule: SiteRule = {
	id: 'site.article',
	match: { hostnames: ['example.test'], pathPrefixes: ['/posts/'], requiredSelectors: ['#chosen'], forbiddenSelectors: ['.blocked'] },
	content: ['#stale', '#chosen'],
	remove: ['.promotion'],
};

function plain(result: Awaited<ReturnType<typeof read>>): string {
	expect(result.status).toBe('success');
	if (result.status !== 'success') throw new Error('read failed');
	const exported = exportDocument(result.profile, { format: 'plain' });
	if (exported.status === 'failure') throw new Error('export failed');
	return exported.output;
}

describe('public declarative site rules', () => {
	test.each([read, browserRead])('selects and filters through a formal entry while preserving source ownership', async (readEntry) => {
		const doc = parseDocument(html, url);
		const before = doc.documentElement.outerHTML;
		const result = await readEntry(doc, { url, rules: [rule], diagnostics: true });
		const output = plain(result);
		expect(output).toContain('Selected text');
		expect(output).toContain('const answer = 42;');
		expect(output).not.toContain('Promotion');
		expect(output).not.toContain('Other article');
		expect(doc.documentElement.outerHTML).toBe(before);
		if (result.status === 'success') expect(result.diagnostics).toContainEqual({ code: 'rule-applied', path: '/options/rules', message: rule.id });
	});

	test('explicit DOM rules prevent platform network extraction', async () => {
		const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network must not run'));
		try {
			const result = await read(html, { url: 'https://www.youtube.com/watch?v=example', rules: [{ ...rule, match: { requiredSelectors: ['#chosen'] } }] });
			expect(plain(result)).toContain('Selected text');
			expect(fetch).not.toHaveBeenCalled();
		} finally { fetch.mockRestore(); }
	});

	test('stale content rules fall back and emit a diagnostic', async () => {
		const stale = { ...rule, content: ['#missing'], remove: undefined };
		const result = await read(html, { url, rules: [stale], diagnostics: true });
		expect(result.status).toBe('success');
		if (result.status === 'success') expect(result.diagnostics).toContainEqual({ code: 'rule-content-missing', path: '/options/rules', message: rule.id });
	});

	test('removal-only rules work and cannot remove the document or chosen root', async () => {
		const result = await read(html, { url, rules: [{ ...rule, remove: ['html', 'body', '#chosen', '.promotion'] }] });
		expect(plain(result)).toContain('Selected text');
		expect(plain(result)).not.toContain('Promotion');
		const removalOnly = await read(html, { url, rules: [{ id: 'remove.promotions', match: { hostnames: ['example.test'] }, remove: ['.promotion'] }] });
		expect(plain(removalOnly)).not.toContain('Promotion');
	});

	test('no rules and an empty rule list produce identical Profiles', async () => {
		const baseline = await read(html, { url });
		const empty = await read(html, { url, rules: [] });
		expect(empty).toEqual(baseline);
	});

	test('invalid selector failure does not consume the input document', async () => {
		const doc = parseDocument(html, url);
		const rejected = await read(doc, { url, rules: [{ ...rule, remove: ['['] }] });
		expect(rejected).toMatchObject({ status: 'failure', issues: [{ code: 'rule-selector-invalid' }] });
		expect((await read(doc, { url })).status).toBe('success');
	});

	test.each([null, {}, [rule, rule], [{ ...rule, handler: () => 'remote code' }], [{ ...rule, content: [] }], [{ ...rule, match: {} }], [{ ...rule, match: { pathPrefixes: ['bad'] } }]])('rejects invalid rule data before parsing', async rules => {
		const parseHtml = vi.fn(() => parseDocument(html, url));
		const result = await read(html, { url, parseHtml, rules } as never);
		expect(result).toMatchObject({ status: 'failure', error: { code: 'READ_INPUT_INVALID' } });
		expect(parseHtml).not.toHaveBeenCalled();
	});
});

describe('rule resolution and ownership', () => {
	test('matches hostname boundaries, paths, and DOM conditions deterministically', () => {
		const rules: SiteRule[] = [
			{ id: 'wildcard', match: { hostnames: ['*.example.test'], pathPrefixes: ['/posts/'] }, content: ['#first'] },
			{ id: 'second', match: { requiredSelectors: ['#second'], forbiddenSelectors: ['.blocked'] }, content: ['#second'], remove: ['.promo'] },
		];
		const has = (selector: string) => ['#first', '#second'].includes(selector);
		expect(resolveSiteRules(rules, 'https://sub.example.test/posts/a', has).contentSelector).toBe('#first');
		expect(resolveSiteRules(rules, 'https://example.test/posts/a', has).contentSelector).toBe('#second');
		expect(resolveSiteRules(rules, 'https://evilexample.test/posts/a', has).contentSelector).toBe('#second');
		expect(resolveSiteRules(rules, 'https://sub.example.test/other', has).ids).toEqual(['second']);
		expect(resolveSiteRules(rules, url, () => true).ids).toEqual([]);
	});

	test('rule validation rejects accessors without executing them', () => {
		const getter = vi.fn(() => '#chosen');
		const selectors: string[] = [];
		Object.defineProperty(selectors, '0', { get: getter, enumerable: true });
		expect(validateSiteRules([{ ...rule, content: selectors }]).ok).toBe(false);
		expect(getter).not.toHaveBeenCalled();
		const revoked = Proxy.revocable([], {});
		revoked.revoke();
		expect(validateSiteRules(revoked.proxy).ok).toBe(false);
	});

	test('validation snapshots and freezes host data', () => {
		const content = ['#chosen'];
		const validated = validateSiteRules([{ ...rule, content }]);
		expect(validated.ok).toBe(true);
		if (!validated.ok) return;
		content.push('#other');
		expect(validated.rules[0]?.content).toEqual(['#chosen']);
		expect(Object.isFrozen(validated.rules[0]?.match)).toBe(true);
		expect(Object.isFrozen(validated.rules[0]?.content)).toBe(true);
	});
});
