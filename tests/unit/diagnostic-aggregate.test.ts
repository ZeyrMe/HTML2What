import { describe, expect, test } from 'vitest';
import {
	aggregateRemovalSnapshot,
	createDiagnosticAggregator,
	MAX_AGGREGATED_DIAGNOSTICS,
	serializeDiagnosticAggregate,
	type DiagnosticInput
} from '../../src/diagnostics/aggregate';
import { createDiagnosticLocation } from '../../src/diagnostics/catalog';

describe('RFC-3301 Story C diagnostic aggregation', () => {
	test('deduplicates by code, location, and handler in first-seen order', () => {
		const aggregator = createDiagnosticAggregator();
		const location = createDiagnosticLocation('dom-path', 'html > body > aside');

		aggregator.record({
			code: 'PIPELINE_CONTENT_FALLBACK',
			location,
			details: { selector: '.article' },
			handler: 'content-finder'
		});
		aggregator.record({
			code: 'PIPELINE_CONTENT_FALLBACK',
			location,
			details: { selector: '.article' },
			handler: 'content-finder'
		});
		aggregator.record({
			code: 'PIPELINE_CONTENT_FALLBACK',
			location,
			details: { selector: '.article' },
			handler: 'other-finder'
		});
		aggregator.record({
			code: 'PIPELINE_CONTENT_NOT_FOUND',
			details: {}
		});

		expect(aggregator.size()).toBe(3);
		expect(aggregator.totalCount()).toBe(4);
		expect(aggregator.invalidCount()).toBe(0);
		expect(aggregator.snapshot().map(entry => ({ code: entry.code, handler: entry.handler, count: entry.count }))).toEqual([
			{ code: 'PIPELINE_CONTENT_FALLBACK', handler: 'content-finder', count: 2 },
			{ code: 'PIPELINE_CONTENT_FALLBACK', handler: 'other-finder', count: 1 },
			{ code: 'PIPELINE_CONTENT_NOT_FOUND', handler: undefined, count: 1 }
		]);
		expect(Object.isFrozen(aggregator.snapshot())).toBe(true);
		expect(Object.isFrozen(aggregator.snapshot()[0])).toBe(true);
	});

	test('serializes aggregate records with stable field order and no message', () => {
		const aggregator = createDiagnosticAggregator();
		aggregator.record({
			code: 'PIPELINE_REMOVAL_RECORDED',
			location: createDiagnosticLocation('dom-path', 'html > body > aside'),
			details: { reason: 'noise', selector: '.ad', step: 'removeBySelector' },
			handler: 'selector-rule'
		});
		const entry = aggregator.snapshot()[0];
		if (entry === undefined) throw new Error('expected aggregate entry');
		expect(serializeDiagnosticAggregate(entry)).toBe(
			'{"code":"PIPELINE_REMOVAL_RECORDED","severity":"info","recoverable":true,"stage":"filter","location":{"kind":"dom-path","value":"html > body > aside"},"details":{"step":"removeBySelector","selector":".ad","reason":"noise"},"handler":"selector-rule","count":1}'
		);
		expect(serializeDiagnosticAggregate(entry)).not.toContain('message');
	});

	test('projects legacy removal snapshots without retaining full text', () => {
		const aggregator = createDiagnosticAggregator();
		aggregateRemovalSnapshot(aggregator, [
			{
				step: 'removeBySelector',
				selector: '.sidebar',
				reason: 'navigation',
				path: 'html > body > aside',
				text: 'secret page body should never be copied'
			} as { step: string; selector: string; reason: string; path: string }
		]);
		const entry = aggregator.snapshot()[0];
		if (entry === undefined) throw new Error('expected aggregate entry');
		expect(entry).toMatchObject({
			code: 'PIPELINE_REMOVAL_RECORDED',
			location: { kind: 'dom-path', value: 'html > body > aside' },
			details: { step: 'removeBySelector', selector: '.sidebar', reason: 'navigation' },
			count: 1
		});
		expect(JSON.stringify(entry)).not.toContain('secret page body');
	});

	test('rejects malformed runtime inputs without throwing', () => {
		const aggregator = createDiagnosticAggregator();
		const malformed: readonly unknown[] = [
			null,
			undefined,
			{ code: 'NO_SUCH_CODE', details: {} },
			{ code: 'PIPELINE_CONTENT_FALLBACK', details: { selector: 42 } },
			{ code: 'PIPELINE_CONTENT_FALLBACK', details: { selector: 'ok' }, location: { kind: 'bad', value: 'x' } },
			{ code: 'PIPELINE_CONTENT_FALLBACK', details: { selector: 'ok' }, handler: 42 }
		];
		for (const input of malformed) {
			expect(() => aggregator.record(input as DiagnosticInput)).not.toThrow();
		}
		expect(aggregator.size()).toBe(0);
		expect(aggregator.invalidCount()).toBe(malformed.length);
	});

	test('bounds distinct keys while continuing to count existing keys', () => {
		const aggregator = createDiagnosticAggregator();
		for (let index = 0; index < MAX_AGGREGATED_DIAGNOSTICS + 1; index += 1) {
			aggregator.record({
				code: 'PIPELINE_CONTENT_FALLBACK',
				details: { selector: `selector-${index}` },
				location: { kind: 'profile-path', value: `/items/${index}` }
			});
		}
		expect(aggregator.size()).toBe(MAX_AGGREGATED_DIAGNOSTICS);
		expect(aggregator.totalCount()).toBe(MAX_AGGREGATED_DIAGNOSTICS);
		expect(aggregator.invalidCount()).toBe(1);
		aggregator.record({
			code: 'PIPELINE_CONTENT_FALLBACK',
			details: { selector: 'selector-0' },
			location: { kind: 'profile-path', value: '/items/0' }
		});
		const first = aggregator.snapshot()[0];
		if (first === undefined) throw new Error('expected aggregate entry');
		expect(first.count).toBe(2);
		expect(aggregator.totalCount()).toBe(MAX_AGGREGATED_DIAGNOSTICS + 1);
	});
});
