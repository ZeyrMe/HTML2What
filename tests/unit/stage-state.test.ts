import { describe, expect, test } from 'vitest';
import {
	completeStage,
	createStageState,
	retryStage,
	startStage,
	StageTransitionError,
	type StageStatus
} from '../../src/core/pipeline/stage-state';
import type { StageName } from '../../src/core/pipeline/contracts';

const STAGES: readonly StageName[] = ['find', 'recover', 'filter', 'normalize', 'export'];

describe('RFC-2202 Story A stage state machine', () => {
	test('creates every fixed stage in pending state without runtime dependencies', () => {
		for (const stage of STAGES) {
			const state = createStageState(stage);

			expect(state).toEqual({
				stage,
				status: 'pending',
				attemptId: null,
				attempts: []
			});
			expect(Object.isFrozen(state)).toBe(true);
			expect(Object.isFrozen(state.attempts)).toBe(true);
		}
	});

	test.each([
		['succeeded', undefined],
		['skipped', 'policy-disabled'],
		['failed', 'stage-error']
	] as const)('allows running to %s with the current attempt', (status, reason) => {
		const started = startStage(createStageState('find'), 'find-attempt-1');
		const completed = completeStage(started, status, reason);

		expect(completed.status).toBe(status);
		expect(completed.attemptId).toBe('find-attempt-1');
		expect(completed.attempts).toEqual([
			{
				id: 'find-attempt-1',
				status,
				...(reason ? { reason } : {})
			}
		]);
		expect(Object.isFrozen(completed)).toBe(true);
		expect(Object.isFrozen(completed.attempts[0])).toBe(true);
	});

	test('allows a failed stage to retry exactly once per new attempt id', () => {
		const pending = createStageState('recover');
		const first = startStage(pending, 'recover-attempt-1');
		const failed = completeStage(first, 'failed', 'temporary-source-error');
		const retried = retryStage(failed, 'recover-attempt-2');
		const succeeded = completeStage(retried, 'succeeded');

		expect(retried.status).toBe('running');
		expect(retried.attemptId).toBe('recover-attempt-2');
		expect(retried.attempts).toEqual([
			{ id: 'recover-attempt-1', status: 'failed', reason: 'temporary-source-error' },
			{ id: 'recover-attempt-2', status: 'running' }
		]);
		expect(succeeded.attempts[0]?.status).toBe('failed');
		expect(succeeded.attempts[1]?.status).toBe('succeeded');
	});

	test('rejects illegal transitions and preserves the prior state', () => {
		const pending = createStageState('filter');
		const started = startStage(pending, 'filter-attempt-1');
		const failed = completeStage(started, 'failed', 'broken');
		const succeeded = completeStage(startStage(createStageState('normalize'), 'normalize-attempt-1'), 'succeeded');

		const cases: Array<() => unknown> = [
			() => completeStage(pending, 'succeeded'),
			() => retryStage(pending, 'filter-attempt-2'),
			() => completeStage(started, 'succeeded', undefined, 'wrong-attempt'),
			() => retryStage(failed, 'filter-attempt-1'),
			() => startStage(failed, 'filter-attempt-2'),
			() => startStage(succeeded, 'normalize-attempt-2'),
			() => completeStage(succeeded, 'failed'),
		];

		for (const operation of cases) {
			expect(operation).toThrow(StageTransitionError);
		}
		expect(pending.status).toBe('pending');
		expect(pending.attempts).toHaveLength(0);
		expect(failed.status).toBe('failed');
		expect(failed.attemptId).toBe('filter-attempt-1');
	});

	test('rejects blank and reused attempt IDs, keeping history isolated', () => {
		const pending = createStageState('export');
		expect(() => startStage(pending, '')).toThrow(StageTransitionError);

		const started = startStage(pending, 'export-attempt-1');
		const failed = completeStage(started, 'failed', 'retryable');
		expect(() => retryStage(failed, 'export-attempt-1')).toThrow(StageTransitionError);
		expect(() => retryStage(failed, ' ')).toThrow(StageTransitionError);
		expect(failed.attempts).toEqual([
			{ id: 'export-attempt-1', status: 'failed', reason: 'retryable' }
		]);
	});

	test('exposes a closed status vocabulary for consumers', () => {
		const statuses: readonly StageStatus[] = ['pending', 'running', 'succeeded', 'skipped', 'failed'];
		expect(statuses).toHaveLength(5);
	});
});
