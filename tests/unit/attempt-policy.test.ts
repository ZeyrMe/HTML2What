import { describe, expect, test } from 'vitest';
import {
	ATTEMPT_POLICY_RULES,
	acceptAttempt,
	getAttemptRule,
	shouldAttempt,
	type AttemptFacts
} from '../../src/core/pipeline/attempt-policy';

const facts = (
	wordCount: number,
	contentLength = 1000,
	schemaWordCount: number | null = null,
	hiddenSelector: string | null = '.hidden-article'
): AttemptFacts => ({
	wordCount,
	contentLength,
	schemaWordCount,
	hiddenSelector
});

describe('RFC-2401 Story A AttemptPolicy', () => {
	test('policy contains exactly the five legacy retry rules in order', () => {
		expect(ATTEMPT_POLICY_RULES.map((r) => r.id)).toEqual([
			'partial-selector',
			'hidden',
			'hidden-selector',
			'index',
			'schema-org'
		]);
	});

	describe('triggers', () => {
		test('partial-selector fires strictly below 200 words', () => {
			const rule = getAttemptRule('partial-selector');
			expect(shouldAttempt(rule, facts(199))).toBe(true);
			expect(shouldAttempt(rule, facts(200))).toBe(false);
			expect(shouldAttempt(rule, facts(1000))).toBe(false);
		});

		test('hidden and index fire below 50; focused retry also requires a selector', () => {
			for (const id of ['hidden', 'index'] as const) {
				const rule = getAttemptRule(id);
				expect(shouldAttempt(rule, facts(49))).toBe(true);
				expect(shouldAttempt(rule, facts(50))).toBe(false);
			}
			const focused = getAttemptRule('hidden-selector');
			expect(shouldAttempt(focused, facts(49, 1000, null, '.article'))).toBe(true);
			expect(shouldAttempt(focused, facts(49, 1000, null, null))).toBe(false);
		});

		test('schema-org fires only when schema text exceeds 1.5x word count', () => {
			const rule = getAttemptRule('schema-org');
			expect(shouldAttempt(rule, facts(100, 1000, 151))).toBe(true);
			expect(shouldAttempt(rule, facts(100, 1000, 150))).toBe(false);
			expect(shouldAttempt(rule, facts(100, 1000, null))).toBe(false);
			// No low-content precondition: long articles also qualify.
			expect(shouldAttempt(rule, facts(5000, 1000, 8000))).toBe(true);
		});
	});

	describe('acceptance', () => {
		test('relaxed removals cannot replace prose with a more link-dominated result', () => {
			const incumbent = { ...facts(100), linkDensity: 0.2 };
			const linked = { wordCount: 300, contentLength: 3000, linkDensity: 0.8 };
			for (const id of ['partial-selector', 'hidden', 'hidden-selector'] as const) {
				expect(acceptAttempt(getAttemptRule(id), linked, incumbent)).toBe(false);
				expect(acceptAttempt(getAttemptRule(id), { ...linked, linkDensity: 0.1 }, incumbent)).toBe(true);
			}
			expect(acceptAttempt(getAttemptRule('partial-selector'), linked, { ...facts(0), linkDensity: 0 })).toBe(true);
			expect(acceptAttempt(getAttemptRule('index'), linked, incumbent)).toBe(true);
		});
		test('partial-selector requires > 2x words', () => {
			const rule = getAttemptRule('partial-selector');
			expect(acceptAttempt(rule, { wordCount: 401, contentLength: 0 }, facts(200))).toBe(true);
			expect(acceptAttempt(rule, { wordCount: 400, contentLength: 0 }, facts(200))).toBe(false);
		});

		test('hidden requires > 2x words', () => {
			const rule = getAttemptRule('hidden');
			expect(acceptAttempt(rule, { wordCount: 101, contentLength: 0 }, facts(50))).toBe(true);
			expect(acceptAttempt(rule, { wordCount: 100, contentLength: 0 }, facts(50))).toBe(false);
		});

		test('hidden-selector accepts more words or comparable-but-shorter content', () => {
			const rule = getAttemptRule('hidden-selector');
			// Strictly more words.
			expect(acceptAttempt(rule, { wordCount: 51, contentLength: 9999 }, facts(50, 1000))).toBe(true);
			// Comparable words (> max(20, 70%)) with shorter content.
			expect(acceptAttempt(rule, { wordCount: 36, contentLength: 500 }, facts(50, 1000))).toBe(true);
			// Comparable words but longer content.
			expect(acceptAttempt(rule, { wordCount: 36, contentLength: 2000 }, facts(50, 1000))).toBe(false);
			// Below the 20-word floor.
			expect(acceptAttempt(rule, { wordCount: 15, contentLength: 100 }, facts(20, 1000))).toBe(false);
			// Fewer words, shorter content — rejected.
			expect(acceptAttempt(rule, { wordCount: 30, contentLength: 100 }, facts(50, 1000))).toBe(false);
		});

		test('index accepts any strictly-greater word count', () => {
			const rule = getAttemptRule('index');
			expect(acceptAttempt(rule, { wordCount: 51, contentLength: 0 }, facts(50))).toBe(true);
			expect(acceptAttempt(rule, { wordCount: 50, contentLength: 0 }, facts(50))).toBe(false);
		});

		test('schema-org is accepted unconditionally', () => {
			const rule = getAttemptRule('schema-org');
			expect(acceptAttempt(rule, { wordCount: 1, contentLength: 1 }, facts(5000, 10000, 8000))).toBe(true);
		});
	});

	test('overrides freeze the exact legacy option changes', () => {
		expect(getAttemptRule('partial-selector').override).toEqual({ removePartialSelectors: false });
		expect(getAttemptRule('hidden').override).toEqual({ removeHiddenElements: false });
		expect(getAttemptRule('hidden-selector').override).toEqual({
			removeHiddenElements: false,
			removePartialSelectors: false
		});
		expect(getAttemptRule('hidden-selector').selectorSource).toBe('largest-hidden-content');
		expect(getAttemptRule('index').override).toEqual({
			removeLowScoring: false,
			removePartialSelectors: false,
			removeContentPatterns: false
		});
		expect(getAttemptRule('schema-org').selectorSource).toBe('schema-text-match');
		expect(Object.isFrozen(ATTEMPT_POLICY_RULES)).toBe(true);
		expect(Object.isFrozen(getAttemptRule('hidden-selector').override)).toBe(true);
	});

	test('unknown rule id throws', () => {
		expect(() => getAttemptRule('nope' as never)).toThrow();
	});
});
