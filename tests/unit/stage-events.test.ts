import { describe, expect, test } from 'vitest';
import {
	createStageEvent,
	mapStageError,
	serializeStageError,
	serializeStageEvent,
	type StageEventType
} from '../../src/core/pipeline/stage-events';

describe('RFC-2203 Story A stage events and error normalization', () => {
	test('creates frozen start, success, skip, failure, and fallback events', () => {
		const kinds: readonly StageEventType[] = ['start', 'success', 'skip', 'failure', 'fallback'];
		const error = mapStageError(
			{ message: 'source unavailable', code: 'SOURCE_UNAVAILABLE' },
			{ code: 'SOURCE_UNAVAILABLE', recoverable: true }
		);

		for (const type of kinds) {
			const event = createStageEvent({
				type,
				stage: 'find',
				attemptId: 'find-attempt-1',
				summary: `summary for ${type}`,
				durationMs: type === 'success' ? 12 : undefined,
				error: type === 'failure' || type === 'fallback' ? error : undefined
			});

			expect(event.type).toBe(type);
			expect(event.stage).toBe('find');
			expect(event.attemptId).toBe('find-attempt-1');
			expect(Object.isFrozen(event)).toBe(true);
			if (event.error) {
				expect(event.error).toEqual({
					code: 'SOURCE_UNAVAILABLE',
					message: 'source unavailable',
					recoverable: true
				});
				expect('cause' in event.error).toBe(false);
			}
		}
	});

	test('keeps the original cause in the normalized error but stable output omits it', () => {
		const cause = { code: 'API_TIMEOUT', message: 'upstream timed out', secret: 'do-not-serialize' };
		const error = mapStageError(cause, { code: 'API_TIMEOUT', recoverable: true });

		expect(error.code).toBe('API_TIMEOUT');
		expect(error.message).toBe('upstream timed out');
		expect(error.recoverable).toBe(true);
		expect(error.cause).toBe(cause);
		expect(serializeStageError(error)).toEqual({
			code: 'API_TIMEOUT',
			message: 'upstream timed out',
			recoverable: true
		});
		expect(serializeStageError(error)).not.toHaveProperty('cause');
	});

	test('maps Error and primitive causes to stable codes without throwing', () => {
		const error = mapStageError(new Error('broken stage'), { code: 'STAGE_BROKEN' });
		const primitive = mapStageError('bad input');

		expect(serializeStageError(error)).toEqual({
			code: 'STAGE_BROKEN',
			message: 'broken stage',
			recoverable: false
		});
		expect(primitive.code).toBe('stage-failure');
		expect(primitive.recoverable).toBe(false);
		expect(primitive.message).toContain('bad input');
	});

	test('truncates event summaries and serializes with a stable schema', () => {
		const summary = 'x'.repeat(300);
		const event = createStageEvent({
			type: 'failure',
			stage: 'normalize',
			attemptId: 'normalize-attempt-2',
			summary,
			error: mapStageError(new Error('normalization failed'), { code: 'NORMALIZE_FAILED' })
		});

		expect(event.summary).toHaveLength(160);
		expect(JSON.parse(serializeStageEvent(event))).toEqual({
			type: 'failure',
			stage: 'normalize',
			attemptId: 'normalize-attempt-2',
			summary: 'x'.repeat(160),
			error: {
				code: 'NORMALIZE_FAILED',
				message: 'normalization failed',
				recoverable: false
			}
		});
	});
});
