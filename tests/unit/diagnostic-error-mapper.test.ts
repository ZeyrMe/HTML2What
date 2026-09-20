import { describe, expect, test, vi } from 'vitest';
import {
	classifyThrownValue,
	describeThrownValue,
	isPipelineFailure,
	mapThrownToPipelineFailure,
	MAX_FAILURE_MESSAGE_LENGTH,
	serializePipelineFailure
} from '../../src/diagnostics/error-mapper';
import { getDiagnosticDefinition } from '../../src/diagnostics/catalog';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';
import {
	runOrchestrator,
	runOrchestratorWithPolicy,
	type OrchestratorPorts
} from '../../src/core/pipeline/orchestrator';

type Input = { readonly source: string };
type Root = { readonly id: string };
type Value = { readonly markdown: string };

const SOURCE = Object.freeze({ id: 'mapper-test', kind: 'fixture' });
const ROOT: Root = Object.freeze({ id: 'root' });

function portsThatFailAtFind(cause: unknown): OrchestratorPorts<Input, Root, Value> {
	const located = () => createLocatedContent(
		{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['fixture'] },
		SOURCE
	);
	const recovered = (value: ReturnType<typeof located>) => createRecoveredContent({ root: ROOT, changes: [] }, value);
	const filtered = (value: ReturnType<typeof recovered>) => createFilteredContent({ root: ROOT, removedCount: 0 }, value);
	const normalized = (value: ReturnType<typeof filtered>) => createNormalizedContent({ root: ROOT, html: '<p>ok</p>' }, value);
	const exported = (value: ReturnType<typeof normalized>) => createExportedOutput({ format: 'markdown', value: { markdown: 'ok' } }, value);

	return {
		find: { run: () => { throw cause; }, skip: () => located() },
		recover: { run: value => recovered(value), skip: value => recovered(value) },
		filter: { run: value => filtered(value), skip: value => filtered(value) },
		normalize: { run: value => normalized(value), skip: value => normalized(value) },
		export: { run: value => exported(value), skip: value => exported(value) }
	};
}

describe('RFC-3301 Story B unknown catch value mapper', () => {
	test.each([
		[new Error('boom'), 'error'],
		['boom', 'string'],
		[42, 'number'],
		[true, 'boolean'],
		[42n, 'bigint'],
		[Symbol('boom'), 'symbol'],
		[() => 'boom', 'function'],
		[[], 'array'],
		[{}, 'object'],
		[null, 'null'],
		[undefined, 'undefined']
	] as const)('classifies %s as %s', (value, kind) => {
		expect(classifyThrownValue(value)).toBe(kind);
	});

	test('maps an Error to a frozen terminal failure while retaining cause only in memory', () => {
		const cause = new Error('private details');
		cause.stack = 'Error: private details\n at secret-token';
		const failure = mapThrownToPipelineFailure(cause, 'find', { attemptId: 'find-attempt-2' });

		expect(failure).toMatchObject({
			kind: 'pipeline-failure',
			code: 'PIPELINE_FIND_FAILED',
			stage: 'find',
			severity: 'error',
			recoverable: false,
			boundary: 'find',
			attemptId: 'find-attempt-2',
			message: 'private details',
			details: { causeKind: 'error', attemptId: 'find-attempt-2' },
			cause
		});
		expect(Object.isFrozen(failure)).toBe(true);
		expect(Object.isFrozen(failure.details)).toBe(true);
		const serialized = serializePipelineFailure(failure);
		expect(serialized).toBe(
			'{"code":"PIPELINE_FIND_FAILED","severity":"error","recoverable":false,"stage":"find","boundary":"find","attemptId":"find-attempt-2","details":{"causeKind":"error","attemptId":"find-attempt-2"}}'
		);
		expect(serialized).not.toContain('private details');
		expect(serialized).not.toContain('secret-token');
		const snapshot = JSON.parse(serialized) as Record<string, unknown>;
		expect(snapshot).not.toHaveProperty('cause');
		expect(snapshot).not.toHaveProperty('stack');
		expect(isPipelineFailure(failure)).toBe(true);
		expect(isPipelineFailure({ kind: 'pipeline-failure', code: 'PIPELINE_UNKNOWN' })).toBe(false);
	});

	test('maps every non-Error throwable without inspecting object bodies', () => {
		const cases: readonly [unknown, string][] = [
			['message', 'string'],
			[null, 'null'],
			[undefined, 'undefined'],
			[{ name: 'TypeError', message: 'cross realm' }, 'error'],
			[{ secret: 'do not serialize' }, 'object'],
			[['private body'], 'array']
		];
		for (const [cause, kind] of cases) {
			const failure = mapThrownToPipelineFailure(cause, 'export');
			expect(failure.details).toEqual({ causeKind: kind });
			expect(serializePipelineFailure(failure)).not.toContain('private body');
			expect(failure.cause).toBe(cause);
		}
	});

	test('bounds and sanitizes human-facing descriptions without changing program fields', () => {
		const value = `a\u0000b\u0001${'x'.repeat(MAX_FAILURE_MESSAGE_LENGTH + 10)}`;
		const failure = mapThrownToPipelineFailure(value, 'source');
		expect(failure.message).toHaveLength(MAX_FAILURE_MESSAGE_LENGTH);
		expect(failure.message).toBe(`ab${'x'.repeat(MAX_FAILURE_MESSAGE_LENGTH - 2)}`);
		expect(failure.code).toBe('PIPELINE_SOURCE_FAILED');
		expect(failure.stage).toBe('parse');
	});

	test('keeps recoverable catalog diagnostics distinct from terminal caught failures', () => {
		expect(getDiagnosticDefinition('PIPELINE_ASYNC_FETCH_FAILED')).toMatchObject({
			severity: 'warning',
			recoverable: true,
			stage: 'recover'
		});
		expect(mapThrownToPipelineFailure('fetch threw', 'recover')).toMatchObject({
			code: 'PIPELINE_RECOVER_FAILED',
			severity: 'error',
			recoverable: false,
			stage: 'recover'
		});
	});

	test('does not swallow the original stage error and isolates a throwing failure hook', () => {
		const cause = new Error('original');
		const failures: unknown[] = [];
		const clock = { now: vi.fn(() => 0) };
		expect(() => runOrchestrator({ source: 'fixture' }, portsThatFailAtFind(cause), {
			observer: {
				clock,
				onFailure: failure => failures.push(failure)
			}
		})).toThrow(cause);
		expect(failures).toHaveLength(1);
		expect(failures[0]).toMatchObject({
			code: 'PIPELINE_FIND_FAILED',
			attemptId: 'find-attempt-1',
			cause
		});

		expect(() => runOrchestrator({ source: 'fixture' }, portsThatFailAtFind(cause), {
			observer: { clock, onFailure: () => { throw new Error('hook failed'); } }
		})).toThrow(cause);
	});

	test('maps an exhausted source fallback at the terminal source boundary', async () => {
		const cause = { name: 'FetchError', message: 'source failed' };
		const failures: unknown[] = [];
		const clock = { now: vi.fn(() => 0) };
		const sources = [
			{ id: 'api', run: () => { throw new Error('api failed'); } },
			{ id: 'dom', run: () => { throw cause; } }
		];

		await expect(runOrchestratorWithPolicy({ source: 'fixture' }, portsThatFailAtFind(cause), {
			sources,
			observer: { clock, onFailure: failure => failures.push(failure) }
		})).rejects.toBe(cause);
		expect(failures).toHaveLength(1);
		expect(failures[0]).toMatchObject({
			code: 'PIPELINE_SOURCE_FAILED',
			stage: 'parse',
			boundary: 'source',
			attemptId: 'source-dom',
			cause
		});
	});

	test('keeps hostile thrown objects total and deterministic', () => {
		const hostile = Object.defineProperty({}, 'message', {
			get: () => { throw new Error('getter failed'); }
		});
		expect(() => mapThrownToPipelineFailure(hostile, 'normalize')).not.toThrow();
		const failure = mapThrownToPipelineFailure(hostile, 'normalize');
		expect(failure.details).toEqual({ causeKind: 'object' });
		expect(failure.message).toBe('thrown object without readable message');

		const revocable = Proxy.revocable({}, {});
		revocable.revoke();
		expect(() => mapThrownToPipelineFailure(revocable.proxy, 'filter')).not.toThrow();
		expect(mapThrownToPipelineFailure(revocable.proxy, 'filter').details).toEqual({
			causeKind: 'object'
		});
		expect(isPipelineFailure(revocable.proxy)).toBe(false);
	});
});
