/**
 * AttemptPolicy for the successor engine (RFC-2401 Story A).
 *
 * Pure data + pure evaluators that freeze the historical retry facts as
 * explicit policy rules owned by the application extraction use case.
 * Each rule records the trigger condition, the options override it applies,
 * and the acceptance condition for replacing the incumbent result. This
 * module is DOM-free and has no knowledge of how an attempt is executed.
 *
 * Historical trigger/multiplier baseline: docs/stories/2401-story-a-retry-fact-matrix.zh-CN.md
 * Runtime status: consumed by the application extraction use case for every
 * quality attempt; the historical inline chain has been retired.
 */

/** Options overrides the legacy retry chain can apply to an attempt. */
export interface AttemptOptionsOverride {
	readonly removePartialSelectors?: false;
	readonly removeHiddenElements?: false;
	readonly removeLowScoring?: false;
	readonly removeContentPatterns?: false;
	readonly contentSelector?: string;
}

/** The five legacy retry rules, in evaluation order. */
export type AttemptRuleId =
	| 'partial-selector'
	| 'hidden'
	| 'hidden-selector'
	| 'index'
	| 'schema-org';

/** External selector resolution required by a focused retry. */
export type AttemptSelectorSource = 'largest-hidden-content' | 'schema-text-match';

/**
 * Observable facts a policy decision needs. `schemaWordCount` is the word
 * count of schema.org article text (null when absent); the hidden-selector
 * target is supplied externally by the attempt executor and must be present
 * before that focused retry can trigger.
 */
export interface AttemptFacts {
	readonly linkDensity?: number;
	/** Incumbent result word count. */
	readonly wordCount: number;
	/** Incumbent result content HTML length. */
	readonly contentLength: number;
	/** Schema.org text word count, or null when no usable schema text. */
	readonly schemaWordCount: number | null;
	/** Selector found by the executor for the hidden-selector retry, if any. */
	readonly hiddenSelector: string | null;
}

/** Word-count/content-length snapshot of a completed attempt. */
export interface AttemptOutcome {
	readonly linkDensity?: number;
	readonly wordCount: number;
	readonly contentLength: number;
}

/** One frozen policy rule; the array below is the behavior specification. */
export interface AttemptRule {
	readonly id: AttemptRuleId;
	/** Word-count threshold below which the rule triggers. */
	readonly triggerMaxWordCount: number | null;
	/** Schema.org multiplier that arms the schema rule (null for others). */
	readonly schemaMultiplier: number | null;
	/** Options override applied when the rule triggers. */
	readonly override: AttemptOptionsOverride;
	/** Dynamic selector source used to complete this rule's override, if any. */
	readonly selectorSource?: AttemptSelectorSource;
	/** Accepted word-count improvement over the incumbent. */
	readonly acceptMinMultiplier: number | null;
	/** Strictly-greater comparison (index rule) instead of multiplier. */
	readonly acceptStrictlyGreater: boolean;
	/** Focused-content alternative acceptance (hidden-selector rule). */
	readonly acceptFocusedAlternative: boolean;
}

/**
 * Ordered retry rules. Link-density evidence additionally guards relaxed
 * removal acceptance; the index rule intentionally supports link collections.
 */
export const ATTEMPT_POLICY_RULES: readonly AttemptRule[] = Object.freeze([
	Object.freeze({
		id: 'partial-selector',
		triggerMaxWordCount: 200,
		schemaMultiplier: null,
		override: Object.freeze({ removePartialSelectors: false }),
		acceptMinMultiplier: 2,
		acceptStrictlyGreater: false,
		acceptFocusedAlternative: false
	}),
	Object.freeze({
		id: 'hidden',
		triggerMaxWordCount: 50,
		schemaMultiplier: null,
		override: Object.freeze({ removeHiddenElements: false }),
		acceptMinMultiplier: 2,
		acceptStrictlyGreater: false,
		acceptFocusedAlternative: false
	}),
	Object.freeze({
		// contentSelector is supplied by the executor (largest hidden subtree).
		id: 'hidden-selector',
		triggerMaxWordCount: 50,
		schemaMultiplier: null,
		override: Object.freeze({
			removeHiddenElements: false,
			removePartialSelectors: false
		}),
		acceptMinMultiplier: null,
		selectorSource: 'largest-hidden-content',
		acceptStrictlyGreater: true,
		acceptFocusedAlternative: true
	}),
	Object.freeze({
		id: 'index',
		triggerMaxWordCount: 50,
		schemaMultiplier: null,
		override: Object.freeze({
			removeLowScoring: false,
			removePartialSelectors: false,
			removeContentPatterns: false
		}),
		acceptMinMultiplier: null,
		acceptStrictlyGreater: true,
		acceptFocusedAlternative: false
	}),
	Object.freeze({
		// contentSelector is derived from schema text matching by the executor.
		id: 'schema-org',
		triggerMaxWordCount: null,
		schemaMultiplier: 1.5,
		override: Object.freeze({}),
		selectorSource: 'schema-text-match',
		// Schema retry result is accepted unconditionally.
		acceptMinMultiplier: null,
		acceptStrictlyGreater: false,
		acceptFocusedAlternative: false
	})
]);

const RULE_BY_ID: ReadonlyMap<AttemptRuleId, AttemptRule> = new Map(
	ATTEMPT_POLICY_RULES.map((rule) => [rule.id, rule])
);

export function getAttemptRule(id: AttemptRuleId): AttemptRule {
	const rule = RULE_BY_ID.get(id);
	if (!rule) throw new Error(`Unknown attempt rule: ${id}`);
	return rule;
}

/**
 * Should the rule fire for the given incumbent facts? Mirrors the guard of
 * each legacy `if` block:
 * - word-count rules fire strictly below their threshold;
 * - schema-org fires when schema text exceeds 1.5x the incumbent word count.
 */
export function shouldAttempt(rule: AttemptRule, facts: AttemptFacts): boolean {
	if (rule.id === 'hidden-selector' && facts.hiddenSelector === null) return false;
	if (rule.triggerMaxWordCount !== null) {
		return facts.wordCount < rule.triggerMaxWordCount;
	}
	if (rule.schemaMultiplier !== null) {
		return (
			facts.schemaWordCount !== null && facts.schemaWordCount > facts.wordCount * rule.schemaMultiplier
		);
	}
	return false;
}

/**
 * Should an attempt's outcome replace the incumbent? Mirrors the acceptance
 * conditions of the historical retry blocks, with a link-density quality guard.
 */
export function acceptAttempt(rule: AttemptRule, outcome: AttemptOutcome, incumbent: AttemptFacts): boolean {
	if (rule.id === 'schema-org') return true;
	// Relaxed removal may recover navigation and recommendation links. A
	// larger, more link-dominated result is not evidence of recovered prose.
	// The index retry deliberately supports link collections; an empty
	// incumbent also has no prose to protect.
	if (rule.id !== 'index' && incumbent.wordCount > 0 &&
		outcome.linkDensity !== undefined && incumbent.linkDensity !== undefined &&
		outcome.linkDensity > 0.5 && outcome.linkDensity > incumbent.linkDensity) return false;

	if (rule.acceptFocusedAlternative) {
		// hidden-selector: strictly more words, OR comparable words (>70%,
		// floor 20) with strictly shorter (better focused) content HTML.
		return (
			outcome.wordCount > incumbent.wordCount ||
			(outcome.wordCount > Math.max(20, incumbent.wordCount * 0.7) &&
				outcome.contentLength < incumbent.contentLength)
		);
	}
	if (rule.acceptStrictlyGreater) {
		return outcome.wordCount > incumbent.wordCount;
	}
	if (rule.acceptMinMultiplier !== null) {
		return outcome.wordCount > incumbent.wordCount * rule.acceptMinMultiplier;
	}
	return false;
}
