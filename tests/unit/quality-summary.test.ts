import { describe, expect, test } from 'vitest';
import {
	aggregateRecoveryQuality,
	createRecoveryQualityItem,
	MAX_QUALITY_BEHAVIORS,
	MAX_QUALITY_FAILURE_GROUPS,
	NO_HANDLER_ID,
	NO_RULE_ID,
	OVERFLOW_BEHAVIOR,
	serializeRecoveryQualitySummary,
	type RecoveryQualityItem
} from '../../src/diagnostics/quality';

function expectDeeplyFrozen(value: unknown): void {
	expect(Object.isFrozen(value)).toBe(true);
	if (Array.isArray(value)) {
		for (const item of value) expectDeeplyFrozen(item);
		return;
	}
	if (typeof value === 'object' && value !== null) {
		for (const child of Object.values(value)) expectDeeplyFrozen(child);
	}
}

function item(input: Record<string, unknown>): RecoveryQualityItem {
	const result = createRecoveryQualityItem({ kind: 'quality-item', ...input });
	if (!result.ok) throw new Error(`invalid fixture: ${result.error.reason}`);
	return result.value;
}

describe('RFC-3303 Story B recovery quality aggregation', () => {
	test('constructs closed, frozen quality items for all recovery states', () => {
		const fixtures = [
			{ behavior: 'math', stage: 'recover', status: 'exact' },
			{ behavior: 'code', stage: 'normalize', status: 'reconstructed', handlerId: 'code-handler' },
			{ behavior: 'image', stage: 'recover', status: 'failed', diagnosticCode: 'PIPELINE_RECOVER_FAILED' },
			{ behavior: 'footnote', stage: 'normalize', status: 'absence' }
		];
		for (const fixture of fixtures) {
			const result = createRecoveryQualityItem({ kind: 'quality-item', ...fixture });
			expect(result.ok).toBe(true);
			if (result.ok) expectDeeplyFrozen(result.value);
		}
	});

	test('rejects malformed or status-inconsistent quality items', () => {
		const malformed = [
			null,
			{ kind: 'wrong', behavior: 'math', stage: 'recover', status: 'exact' },
			{ kind: 'quality-item', behavior: '', stage: 'recover', status: 'exact' },
			{ kind: 'quality-item', behavior: 'math', stage: 'unknown', status: 'exact' },
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'unknown' },
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'failed' },
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'failed', diagnosticCode: 'NO_SUCH_CODE' },
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', diagnosticCode: 'PIPELINE_RECOVER_FAILED' },
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', extra: true }
		];
		for (const input of malformed) {
			const result = createRecoveryQualityItem(input);
			expect(result.ok).toBe(false);
		}
	});

	test('aggregates by behavior, canonical stage order, handler, and status', () => {
		const source = [
			item({ behavior: 'math', stage: 'recover', status: 'failed', handlerId: 'math-handler', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' }),
			item({ behavior: 'code', stage: 'normalize', status: 'exact', handlerId: 'code-handler' }),
			item({ behavior: 'math', stage: 'recover', status: 'exact', handlerId: 'math-handler' }),
			item({ behavior: 'image', stage: 'find', status: 'absence' }),
			item({ behavior: 'math', stage: 'normalize', status: 'reconstructed', handlerId: 'math-normalizer' }),
			item({ behavior: 'footnote', stage: 'normalize', status: 'failed', handlerId: 'footnote-handler', diagnosticCode: 'NORMALIZE_FOOTNOTE_DANGLING' }),
			item({ behavior: 'math', stage: 'recover', status: 'failed', handlerId: 'math-handler', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' }),
			item({ behavior: 'math', stage: 'recover', status: 'failed', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' })
		];
		const summary = aggregateRecoveryQuality(source);

		expect(summary.itemTotal).toBe(source.length);
		expect(summary.behaviors.map(behavior => behavior.behavior)).toEqual(['code', 'footnote', 'image', 'math']);
		const math = summary.behaviors.find(behavior => behavior.behavior === 'math');
		expect(math).toMatchObject({ exact: 1, reconstructed: 1, failed: 3, absence: 0, total: 5 });
		expect(math?.stages.map(stage => stage.stage)).toEqual(['recover', 'normalize']);
		expect(math?.stages[0]).toMatchObject({ stage: 'recover', exact: 1, failed: 3, total: 4 });
		expect(math?.handlers.map(handler => handler.handlerId)).toEqual([NO_HANDLER_ID, 'math-handler', 'math-normalizer']);
		expect(summary.keyFailures).toEqual([
			{
				behavior: 'footnote',
				stage: 'normalize',
				handlerId: 'footnote-handler',
				diagnosticCode: 'NORMALIZE_FOOTNOTE_DANGLING',
				count: 1
			},
			{
				behavior: 'math',
				stage: 'recover',
				handlerId: NO_HANDLER_ID,
				diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED',
				count: 1
			},
			{
				behavior: 'math',
				stage: 'recover',
				handlerId: 'math-handler',
				diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED',
				count: 2
			}
		]);
		expect(summary).not.toHaveProperty('score');
	});

	test('is deterministic regardless of input order and preserves critical failures', () => {
		const items = [
			item({ behavior: 'math', stage: 'recover', status: 'failed', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' }),
			item({ behavior: 'math', stage: 'recover', status: 'exact' }),
			item({ behavior: 'code', stage: 'normalize', status: 'reconstructed' })
		];
		const first = aggregateRecoveryQuality(items);
		const second = aggregateRecoveryQuality([...items].reverse());
		expect(serializeRecoveryQualitySummary(first)).toBe(serializeRecoveryQualitySummary(second));
		expect(first.keyFailures).toHaveLength(1);
		expect(first.keyFailures[0]?.diagnosticCode).toBe('NORMALIZE_MATH_CONVERSION_FAILED');
	});

	test('ignores malformed raw inputs while counting only canonical items', () => {
		const summary = aggregateRecoveryQuality([
			item({ behavior: 'math', stage: 'recover', status: 'exact' }),
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'failed' } as RecoveryQualityItem,
			{ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', confidence: 0.5 } as RecoveryQualityItem
		]);
		expect(summary.itemTotal).toBe(1);
		expect(summary.behaviors[0]).toMatchObject({ behavior: 'math', exact: 1, total: 1 });
	});

	test('reports behavior and failure-group budgets instead of silently losing counts', () => {
		const behaviorItems = Array.from({ length: MAX_QUALITY_BEHAVIORS + 1 }, (_, index) =>
			item({ behavior: `behavior-${index}`, stage: 'recover', status: 'exact' })
		);
		const behaviorSummary = aggregateRecoveryQuality(behaviorItems);
		expect(behaviorSummary.behaviorOverflowed).toBe(true);
		expect(behaviorSummary.behaviors).toHaveLength(MAX_QUALITY_BEHAVIORS + 1);
		expect(behaviorSummary.behaviors.at(-1)).toMatchObject({ behavior: OVERFLOW_BEHAVIOR, total: 1 });

		const failureItems = Array.from({ length: MAX_QUALITY_FAILURE_GROUPS + 1 }, (_, index) =>
			item({ behavior: `failure-${index}`, stage: 'recover', status: 'failed', diagnosticCode: 'PIPELINE_RECOVER_FAILED' })
		);
		const failureSummary = aggregateRecoveryQuality(failureItems);
		expect(failureSummary.keyFailures).toHaveLength(MAX_QUALITY_FAILURE_GROUPS);
		expect(failureSummary.overflowFailureGroups).toBe(1);
	});

	test('deep-freezes nested output and serializes with a stable schema', () => {
		const summary = aggregateRecoveryQuality([
			item({ behavior: 'math', stage: 'recover', status: 'failed', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' })
		]);
		expectDeeplyFrozen(summary);
		expect(serializeRecoveryQualitySummary(summary)).toBe(
		'{"kind":"quality-summary","itemTotal":1,"behaviors":[{"behavior":"math","exact":0,"reconstructed":0,"failed":1,"absence":0,"total":1,"stages":[{"stage":"recover","exact":0,"reconstructed":0,"failed":1,"absence":0,"total":1}],"handlers":[{"handlerId":"(no-handler)","exact":0,"reconstructed":0,"failed":1,"absence":0,"total":1}],"rules":[{"ruleId":"(no-rule)","exact":0,"reconstructed":0,"failed":1,"absence":0,"total":1}]}],"keyFailures":[{"behavior":"math","stage":"recover","handlerId":"(no-handler)","diagnosticCode":"NORMALIZE_MATH_CONVERSION_FAILED","count":1}],"overflowFailureGroups":0,"behaviorOverflowed":false}'
	);
	});

	test('aggregates a rule breakdown per behavior (PRD P3.3: by stage, handler, rule, and status)', () => {
		const source = [
			item({ behavior: 'math', stage: 'recover', status: 'exact', ruleId: 'math/katex-display' }),
			item({ behavior: 'math', stage: 'recover', status: 'reconstructed', ruleId: 'math/katex-inline' }),
			item({ behavior: 'math', stage: 'recover', status: 'failed', ruleId: 'math/katex-display', diagnosticCode: 'NORMALIZE_MATH_CONVERSION_FAILED' }),
			item({ behavior: 'math', stage: 'recover', status: 'exact' })
		];
		const summary = aggregateRecoveryQuality(source);

		const math = summary.behaviors.find(behavior => behavior.behavior === 'math');
		expect(math?.rules.map(rule => rule.ruleId)).toEqual([NO_RULE_ID, 'math/katex-display', 'math/katex-inline']);
		expect(math?.rules.find(rule => rule.ruleId === 'math/katex-display')).toMatchObject({ exact: 1, failed: 1, total: 2 });
		expect(math?.rules.find(rule => rule.ruleId === NO_RULE_ID)).toMatchObject({ exact: 1, total: 1 });
		expect(math?.rules.every(rule => Object.isFrozen(rule))).toBe(true);

		// Recomputable: same items in any order produce the identical summary.
		const reordered = aggregateRecoveryQuality([...source].reverse());
		expect(serializeRecoveryQualitySummary(reordered)).toBe(serializeRecoveryQualitySummary(summary));

		// The rule dimension is validated like handlerId: bounded identifier, closed field set.
		expect(createRecoveryQualityItem({ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', ruleId: '' }).ok).toBe(false);
		expect(createRecoveryQualityItem({ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', ruleId: 7 }).ok).toBe(false);
		const long = createRecoveryQualityItem({ kind: 'quality-item', behavior: 'math', stage: 'recover', status: 'exact', ruleId: 'r'.repeat(500) });
		expect(long.ok && long.value.ruleId).toBe('r'.repeat(128));
	});
});
