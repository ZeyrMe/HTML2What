import { describe, expect, test, vi } from 'vitest';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';
import {
	runOrchestrator,
	type OrchestratorPorts,
	type StageObserver
} from '../../src/core/pipeline/orchestrator';
import type { StageEvent } from '../../src/core/pipeline/stage-events';

type Root = { readonly id: string };
type Input = { readonly source: string };
type Value = { readonly markdown: string };

const SOURCE = Object.freeze({ id: 'observer-test', kind: 'memory' });
const ROOT = Object.freeze({ id: 'root-1' });

function createPorts(): OrchestratorPorts<Input, Root, Value> {
	const located = createLocatedContent(
		{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['observer'] },
		SOURCE
	);
	const recovered = createRecoveredContent({ root: ROOT, changes: [] }, located);
	const filtered = createFilteredContent({ root: ROOT, removedCount: 0 }, recovered);
	const normalized = createNormalizedContent({ root: ROOT, html: '<article>observer</article>' }, filtered);
	const exported = createExportedOutput(
		{ format: 'markdown', value: Object.freeze({ markdown: '# observer' }) },
		normalized
	);
	return {
		find: { run: vi.fn(() => located), skip: vi.fn(() => located) },
		recover: { run: vi.fn(() => recovered), skip: vi.fn(() => recovered) },
		filter: { run: vi.fn(() => filtered), skip: vi.fn(() => filtered) },
		normalize: { run: vi.fn(() => normalized), skip: vi.fn(() => normalized) },
		export: { run: vi.fn(() => exported), skip: vi.fn(() => exported) }
	};
}

function createClock(): { readonly clock: StageObserver['clock']; readonly calls: ReturnType<typeof vi.fn> } {
	let now = 100;
	const calls = vi.fn(() => {
		now += 10;
		return now;
	});
	return { clock: { now: calls }, calls };
}

describe('RFC-2203 Story B stage observer', () => {
	test('publishes ordered lifecycle events and aggregates monotonic durations', () => {
		const events: StageEvent[] = [];
		const { clock, calls } = createClock();
		const observer: StageObserver = { clock, listener: event => events.push(event) };

		const result = runOrchestrator({ source: 'fixture' }, createPorts(), { observer });

		expect(events.map(event => `${event.stage}:${event.type}`)).toEqual([
			'find:start', 'find:success',
			'recover:start', 'recover:success',
			'filter:start', 'filter:success',
			'normalize:start', 'normalize:success',
			'export:start', 'export:success'
		]);
		expect(events.filter(event => event.type === 'success').map(event => event.durationMs)).toEqual([
			10, 10, 10, 10, 10
		]);
		expect(result.timings).toEqual({ find: 10, recover: 10, filter: 10, normalize: 10, export: 10 });
		expect(calls).toHaveBeenCalledTimes(10);
	});

	test('publishes skip events and isolates listener failures from the result', () => {
		const events: StageEvent[] = [];
		const { clock } = createClock();
		const listener = vi.fn((event: StageEvent) => {
			events.push(event);
			throw new Error(`listener failed for ${event.stage}`);
		});
		const observer: StageObserver = { clock, listener };

		const result = runOrchestrator({ source: 'fixture' }, createPorts(), {
			observer,
			skip: ['recover']
		});

		expect(result.output.payload.value).toEqual({ markdown: '# observer' });
		expect(events.map(event => `${event.stage}:${event.type}`)).toContain('recover:skip');
		expect(result.stages.find(stage => stage.stage === 'recover')?.status).toBe('skipped');
		expect(listener).toHaveBeenCalled();
	});

	test('preserves the original stage error when an observer listener also throws', () => {
		const { clock } = createClock();
		const observer: StageObserver = {
			clock,
			listener: () => {
				throw new Error('listener failed');
			}
		};
		const ports = createPorts();
		vi.mocked(ports.filter.run).mockImplementation(() => {
			throw new Error('filter failed');
		});

		expect(() => runOrchestrator({ source: 'fixture' }, ports, { observer })).toThrow('filter failed');
	});

	test('does not access the clock or listener when observation is disabled', () => {
		const { clock, calls } = createClock();
		const listener = vi.fn();

		const result = runOrchestrator({ source: 'fixture' }, createPorts());

		expect(result.output.payload.value).toEqual({ markdown: '# observer' });
		expect(calls).not.toHaveBeenCalled();
		expect(listener).not.toHaveBeenCalled();
		expect(clock.now).not.toHaveBeenCalled();
	});
});
