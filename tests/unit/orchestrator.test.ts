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
	type StagePort
} from '../../src/core/pipeline/orchestrator';
import { StageTransitionError } from '../../src/core/pipeline/stage-state';

type Root = { readonly id: string };
type Input = { readonly source: string };
type Value = { readonly markdown: string };

const SOURCE = Object.freeze({ id: 'orchestrator-test', kind: 'memory' });
const ROOT = Object.freeze({ id: 'root-1' });

function createPorts(events: string[] = []): OrchestratorPorts<Input, Root, Value> {
	const located = createLocatedContent(
		{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['fixture'] },
		SOURCE
	);
	const recovered = createRecoveredContent(
		{ root: ROOT, changes: ['recovered'] },
		located
	);
	const filtered = createFilteredContent(
		{ root: ROOT, removedCount: 1 },
		recovered
	);
	const normalized = createNormalizedContent(
		{ root: ROOT, html: '<article>fixture</article>' },
		filtered
	);
	const exported = createExportedOutput(
		{ format: 'markdown', value: Object.freeze({ markdown: '# fixture' }) },
		normalized
	);

	const port = <I, O>(name: string, output: O): StagePort<I, O> => ({
		run: vi.fn((input: I) => {
			void input;
			events.push(`${name}:run`);
			return output;
		}),
		skip: vi.fn((input: I) => {
			void input;
			events.push(`${name}:skip`);
			return output;
		})
	});

	return {
		find: port('find', located),
		recover: port('recover', recovered),
		filter: port('filter', filtered),
		normalize: port('normalize', normalized),
		export: port('export', exported)
	};
}

describe('RFC-2202 Story B fixed five-stage orchestrator', () => {
	test('runs find, recover, filter, normalize, export exactly once in order', () => {
		const events: string[] = [];
		const ports = createPorts(events);
		const result = runOrchestrator({ source: 'fixture' }, ports);

		expect(events).toEqual([
			'find:run',
			'recover:run',
			'filter:run',
			'normalize:run',
			'export:run'
		]);
		expect(result.output.stage).toBe('export');
		expect(result.output.payload.value).toEqual({ markdown: '# fixture' });
		expect(result.output.source).toEqual(SOURCE);
		expect(result.stages.map(stage => stage.stage)).toEqual([
			'find', 'recover', 'filter', 'normalize', 'export'
		]);
		expect(result.stages.map(stage => stage.status)).toEqual([
			'succeeded', 'succeeded', 'succeeded', 'succeeded', 'succeeded'
		]);
		expect(Object.isFrozen(result.stages)).toBe(true);
	});

	test('uses the explicit skip port and does not run the skipped stage', () => {
		const events: string[] = [];
		const ports = createPorts(events);
		const result = runOrchestrator({ source: 'fixture' }, ports, { skip: ['recover'] });

		expect(events).toEqual([
			'find:run',
			'recover:skip',
			'filter:run',
			'normalize:run',
			'export:run'
		]);
		expect(result.stages.find(stage => stage.stage === 'recover')?.status).toBe('skipped');
		expect(result.stages.filter(stage => stage.stage !== 'recover').every(stage => stage.status === 'succeeded')).toBe(true);

		const recover = ports.recover;
		expect(recover.run).toHaveBeenCalledTimes(0);
		expect(recover.skip).toHaveBeenCalledTimes(1);
	});

	test('preserves typed stage hand-offs and rejects a failed port without calling later stages', () => {
		const events: string[] = [];
		const ports = createPorts(events);
		vi.mocked(ports.filter.run).mockImplementation(() => {
			events.push('filter:run');
			throw new Error('filter failed');
		});

		expect(() => runOrchestrator({ source: 'fixture' }, ports)).toThrow('filter failed');
		expect(events).toEqual(['find:run', 'recover:run', 'filter:run']);
		expect(ports.normalize.run).toHaveBeenCalledTimes(0);
		expect(ports.export.run).toHaveBeenCalledTimes(0);
	});

	test('rejects duplicate skip directives before invoking ports', () => {
		const ports = createPorts();

		expect(() => runOrchestrator({ source: 'fixture' }, ports, {
			skip: ['recover', 'recover']
		})).toThrow(StageTransitionError);
		expect(ports.find.run).toHaveBeenCalledTimes(0);
	});
});
