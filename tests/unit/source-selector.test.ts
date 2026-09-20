import { describe, expect, test } from 'vitest';
import {
	createSourceMatch,
	createSourceProbe,
	type SourceMatch,
	type SourceSelectionResult,
} from '../../src/sources/selection/contracts';
import {
	selectSourceAdapters,
	type SourceAdapterRegistration,
} from '../../src/sources/selection/selector';

function probe() {
	const result = createSourceProbe({
		url: 'https://example.test/article',
		capabilities: [],
		domHints: [],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function match(
	applicable: boolean,
	specificity: number,
	requirements: SourceMatch['requirements'] = [],
	explanation = 'fixture match',
): SourceSelectionResult<SourceMatch> {
	return createSourceMatch({ applicable, specificity, requirements, explanation });
}

function adapter(
	id: string,
	priority: number,
	result: SourceSelectionResult<SourceMatch>,
	counts: { probe: number; load: number },
): SourceAdapterRegistration {
	return {
		id,
		priority,
		canHandle: () => {
			counts.probe += 1;
			return result;
		},
		load: async () => {
			counts.load += 1;
			return { status: 'failed', error: { code: 'unused', message: 'selector must not load' } };
		},
	};
}

function selection(adapters: readonly SourceAdapterRegistration[], disabledAdapterIds?: readonly string[]) {
	return selectSourceAdapters({ adapters, probe: probe(), disabledAdapterIds });
}

describe('RFC-4102 Story B deterministic source selector', () => {
	test('sorts by specificity, priority, then stable id and pins DOM last', () => {
		const counts = { probe: 0, load: 0 };
		const registrations = [
			adapter('zeta', 1, match(true, 8), counts),
			adapter('defuddle.dom', -1000, match(false, 99), counts),
			adapter('api.low', 99, match(true, 9), counts),
			adapter('beta', 5, match(true, 10), counts),
			adapter('alpha', 1, match(true, 8), counts),
			adapter('api.high', 7, match(true, 10), counts),
		];

		const result = selection(registrations);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.candidates.map((candidate) => candidate.adapterId)).toEqual([
			'api.high',
			'beta',
			'api.low',
			'alpha',
			'zeta',
			'defuddle.dom',
		]);
		expect(result.value.candidates.map((candidate) => candidate.rank)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(result.value.candidates.at(-1)).toMatchObject({
			adapterId: 'defuddle.dom',
			reason: 'dom-fallback',
		});
		expect(result.value.candidates.every((candidate) => Object.isFrozen(candidate))).toBe(true);
		expect(Object.isFrozen(result.value.candidates)).toBe(true);
		expect(counts.load).toBe(0);
		// DOM is pinned without calling its probe; all other adapters are probed once.
		expect(counts.probe).toBe(registrations.length - 1);
	});

	test('is invariant under registration order and explains rejections stably', () => {
		const firstCounts = { probe: 0, load: 0 };
		const secondCounts = { probe: 0, load: 0 };
		const first = [
			adapter('defuddle.dom', 0, match(true, 0), firstCounts),
			adapter('z-disabled', 0, match(true, 100), firstCounts),
			adapter('a-no-match', 0, match(false, 50, [], 'not this page'), firstCounts),
			adapter('m-needs-network', 0, match(true, 90, ['network']), firstCounts),
		];
		const second = [
			adapter('m-needs-network', 0, match(true, 90, ['network']), secondCounts),
			adapter('defuddle.dom', 0, match(true, 0), secondCounts),
			adapter('a-no-match', 0, match(false, 50, [], 'not this page'), secondCounts),
			adapter('z-disabled', 0, match(true, 100), secondCounts),
		];

		const firstResult = selection(first, ['z-disabled']);
		const secondResult = selection(second, ['z-disabled']);
		expect(firstResult.ok && secondResult.ok).toBe(true);
		if (!firstResult.ok || !secondResult.ok) return;
		expect(firstResult.value).toEqual(secondResult.value);
		expect(firstResult.value.rejections.map((rejection) => [rejection.adapterId, rejection.reason])).toEqual([
			['a-no-match', 'not-applicable'],
			['m-needs-network', 'missing-requirements'],
			['z-disabled', 'disabled'],
		]);
		expect(firstResult.value.explanation).toContain('a-no-match(not-applicable)');
		expect(firstResult.value.explanation).toContain('m-needs-network(missing-requirements)');
		expect(firstResult.value.explanation).toContain('z-disabled(disabled)');
		expect(firstCounts.load + secondCounts.load).toBe(0);
	});

	test('records thrown and malformed probes without aborting other adapters', () => {
		const counts = { probe: 0, load: 0 };
		const throwing: SourceAdapterRegistration = {
			id: 'throws',
			priority: 10,
			canHandle: () => {
				counts.probe += 1;
				throw new Error('boom');
			},
			load: async () => {
				counts.load += 1;
				return { status: 'failed', error: { code: 'unused', message: 'unused' } };
			},
		};
		const malformed: SourceAdapterRegistration = {
			id: 'malformed',
			priority: 9,
			canHandle: () => null as SourceSelectionResult<SourceMatch>,
			load: async () => ({ status: 'failed', error: { code: 'unused', message: 'unused' } }),
		};
		const good = adapter('good', 1, match(true, 1), counts);
		const result = selection([throwing, malformed, good, adapter('defuddle.dom', 0, match(true, 0), counts)]);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.candidates.map((candidate) => candidate.adapterId)).toEqual(['good', 'defuddle.dom']);
		expect(result.value.rejections).toEqual([
			{ adapterId: 'malformed', reason: 'match-error', explanation: 'probe returned a malformed selection result' },
			{ adapterId: 'throws', reason: 'probe-error', explanation: 'probe threw instead of returning a result' },
		]);
		expect(counts.load).toBe(0);
	});

	test('rejects invalid selector registrations and cannot disable the DOM fallback', () => {
		const counts = { probe: 0, load: 0 };
		const base = adapter('good', 0, match(true, 1), counts);
		for (const input of [
			{ adapters: [base], probe: probe() },
			{ adapters: [base, adapter('defuddle.dom', 0, match(true, 0), counts)], probe: probe(), disabledAdapterIds: ['defuddle.dom'] },
			{ adapters: [base, adapter('defuddle.dom', 0, match(true, 0), counts)], probe: probe(), extra: true },
		]) {
			const result = selectSourceAdapters(input);
			expect(result.ok).toBe(false);
		}
	});
});
