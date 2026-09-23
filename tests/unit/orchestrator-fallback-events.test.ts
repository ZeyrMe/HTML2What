/**
 * RFC-2203 Story B/C: the orchestrator must make its policy fallback paths
 * observable. `StageEventType` has declared a `fallback` kind since Story A,
 * but until this suite the orchestrator never published one — source
 * fallback and stage retries were only visible as `failure` events. These
 * tests pin the contract: a `fallback` event is published for every failed
 * source that moves to a next source and for every failed stage attempt that
 * still has retry budget, with a `recoverable` error snapshot and no
 * behavior change to output, timings, or error propagation.
 */
import { describe, expect, test, vi } from 'vitest';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';
import {
	runOrchestratorWithPolicy,
	type OrchestratorPorts,
	type OrchestratorSource,
	type StageObserver
} from '../../src/core/pipeline/orchestrator';
import type { StageEvent } from '../../src/core/pipeline/stage-events';

type Root = { readonly id: string };
type Input = { readonly source: string };
type Value = { readonly markdown: string };

const SOURCE = Object.freeze({ id: 'fallback-test', kind: 'memory' });
const ROOT = Object.freeze({ id: 'root-1' });

function createEnvelopes() {
	const located = createLocatedContent(
		{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['fallback'] },
		SOURCE
	);
	const recovered = createRecoveredContent({ root: ROOT, changes: [] }, located);
	const filtered = createFilteredContent({ root: ROOT, removedCount: 0 }, recovered);
	const normalized = createNormalizedContent({ root: ROOT, html: '<article>fallback</article>' }, filtered);
	const exported = createExportedOutput(
		{ format: 'markdown', value: Object.freeze({ markdown: '# fallback' }) },
		normalized
	);
	return { located, recovered, filtered, normalized, exported };
}

function createPorts(): OrchestratorPorts<Input, Root, Value> {
	const envelopes = createEnvelopes();
	return {
		find: { run: vi.fn(() => envelopes.located), skip: vi.fn(() => envelopes.located) },
		recover: { run: vi.fn(() => envelopes.recovered), skip: vi.fn(() => envelopes.recovered) },
		filter: { run: vi.fn(() => envelopes.filtered), skip: vi.fn(() => envelopes.filtered) },
		normalize: { run: vi.fn(() => envelopes.normalized), skip: vi.fn(() => envelopes.normalized) },
		export: { run: vi.fn(() => envelopes.exported), skip: vi.fn(() => envelopes.exported) }
	};
}

function createFakeClock(): StageObserver['clock'] {
	let now = 0;
	return { now: () => (now += 5) };
}

describe('RFC-2203 fallback events for policy recovery paths', () => {
	test('publishes a find fallback event when a failed source moves to the next source', async () => {
		const events: StageEvent[] = [];
		const observer: StageObserver = { clock: createFakeClock(), listener: event => events.push(event) };
		const sources: readonly OrchestratorSource<Input>[] = [
			{ id: 'schema', run: () => Promise.reject(new Error('schema source failed')) },
			{ id: 'dom', run: () => ({ source: 'dom' }) }
		];

		const result = await runOrchestratorWithPolicy({ source: 'initial' }, createPorts(), {
			observer,
			sources
		});

		const fallbacks = events.filter(event => event.type === 'fallback');
		expect(fallbacks).toHaveLength(1);
		expect(fallbacks[0]?.stage).toBe('find');
		expect(fallbacks[0]?.attemptId).toBe('source-schema');
		expect(fallbacks[0]?.summary).toBe("source 'schema' failed; falling back to 'dom'");
		expect(fallbacks[0]?.error).toMatchObject({
			message: 'schema source failed',
			recoverable: true
		});
		// The fallback observation is diagnostic-only: the run still succeeds.
		expect(result.output.payload.value).toEqual({ markdown: '# fallback' });
		// Every other stage still publishes its normal lifecycle.
		expect(events.filter(event => event.stage === 'export').map(event => event.type)).toEqual([
			'start',
			'success'
		]);
	});

	test('publishes a fallback event per retried stage attempt with retry budget remaining', async () => {
		const events: StageEvent[] = [];
		const observer: StageObserver = { clock: createFakeClock(), listener: event => events.push(event) };
		const ports = createPorts();
		let attempts = 0;
		vi.mocked(ports.find.run).mockImplementation(() => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error('find failed once');
			}
			return createEnvelopes().located;
		});

		const result = await runOrchestratorWithPolicy({ source: 'fixture' }, ports, {
			observer,
			maxRetries: 1
		});

		expect(result.output.payload.value).toEqual({ markdown: '# fallback' });
		const findEvents = events.filter(event => event.stage === 'find');
		expect(findEvents.map(event => `${event.type}:${event.attemptId}`)).toEqual([
			'start:find-attempt-1',
			'failure:find-attempt-1',
			'fallback:find-attempt-1',
			'start:find-attempt-2',
			'success:find-attempt-2'
		]);
		const fallback = findEvents.find(event => event.type === 'fallback');
		expect(fallback?.summary).toBe("stage 'find' failed on attempt 1 of 2; retrying");
		expect(fallback?.error).toMatchObject({ message: 'find failed once', recoverable: true });
		// The retried stage keeps its full attempt history in the state machine.
		const findState = result.stages.find(stage => stage.stage === 'find');
		expect(findState?.status).toBe('succeeded');
	});

	test('does not publish a fallback event when retries are exhausted', async () => {
		const events: StageEvent[] = [];
		const observer: StageObserver = { clock: createFakeClock(), listener: event => events.push(event) };
		const ports = createPorts();
		vi.mocked(ports.filter.run).mockImplementation(() => {
			throw new Error('filter always fails');
		});

		await expect(
			runOrchestratorWithPolicy({ source: 'fixture' }, ports, { observer, maxRetries: 2 })
		).rejects.toThrow('filter always fails');

		const filterEvents = events.filter(event => event.stage === 'filter' && event.type === 'fallback');
		// Attempts 1 and 2 move to a next attempt; the final attempt has no budget left.
		expect(filterEvents.map(event => event.attemptId)).toEqual([
			'filter-attempt-1',
			'filter-attempt-2'
		]);
	});

	test('source fallback and stage retry behave identically when observation is disabled', async () => {
		const ports = createPorts();
		let attempts = 0;
		vi.mocked(ports.recover.run).mockImplementation(() => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error('recover failed once');
			}
			return createEnvelopes().recovered;
		});
		const sources: readonly OrchestratorSource<Input>[] = [
			{ id: 'schema', run: () => Promise.reject(new Error('schema source failed')) },
			{ id: 'dom', run: () => ({ source: 'dom' }) }
		];

		// No observer: no clock is read, no event is constructed, and the inert
		// fallback/reportFailure wiring must not change the policy outcome.
		const result = await runOrchestratorWithPolicy({ source: 'initial' }, ports, {
			sources,
			maxRetries: 1
		});

		expect(result.output.payload.value).toEqual({ markdown: '# fallback' });
		expect(attempts).toBe(2);
		expect(result.stages.map(stage => `${stage.stage}:${stage.status}`)).toEqual([
			'find:succeeded',
			'recover:succeeded',
			'filter:succeeded',
			'normalize:succeeded',
			'export:succeeded'
		]);
		expect(result.timings).toEqual({ find: 0, recover: 0, filter: 0, normalize: 0, export: 0 });
	});

	test('isolates fallback listener failures from the policy run', async () => {
		const observer: StageObserver = {
			clock: createFakeClock(),
			listener: event => {
				if (event.type === 'fallback') {
					throw new Error('fallback listener failed');
				}
			}
		};
		const sources: readonly OrchestratorSource<Input>[] = [
			{ id: 'schema', run: () => Promise.reject(new Error('schema source failed')) },
			{ id: 'dom', run: () => ({ source: 'dom' }) }
		];

		const result = await runOrchestratorWithPolicy({ source: 'initial' }, createPorts(), {
			observer,
			sources
		});

		expect(result.output.payload.value).toEqual({ markdown: '# fallback' });
	});
});
