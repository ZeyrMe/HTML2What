import { describe, expect, test, vi } from 'vitest';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent
} from '../../src/core/pipeline/contracts';
import {
	OrchestratorAbortError,
	runOrchestratorWithPolicy,
	type OrchestratorPorts,
	type OrchestratorSource
} from '../../src/core/pipeline/orchestrator';

type Root = { readonly id: string };
type Input = { readonly source: string };
type Value = { readonly markdown: string };

const SOURCE = Object.freeze({ id: 'policy-test', kind: 'memory' });
const ROOT = Object.freeze({ id: 'root-1' });

function createPolicyPorts(events: string[], failFind?: () => boolean): OrchestratorPorts<Input, Root, Value> {
	const locate = () => createLocatedContent(
		{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['policy-fixture'] },
		SOURCE
	);
	const recover = (located: ReturnType<typeof locate>) => createRecoveredContent(
		{ root: ROOT, changes: [] },
		located
	);
	const filter = (recovered: ReturnType<typeof recover>) => createFilteredContent(
		{ root: ROOT, removedCount: 0 },
		recovered
	);
	const normalize = (filtered: ReturnType<typeof filter>) => createNormalizedContent(
		{ root: ROOT, html: '<article>policy</article>' },
		filtered
	);
	const exported = (normalized: ReturnType<typeof normalize>) => createExportedOutput(
		{ format: 'markdown', value: Object.freeze({ markdown: '# policy' }) },
		normalized
	);

	return {
		find: {
			run: vi.fn(() => {
				events.push('find:run');
				if (failFind?.()) throw new Error('find source unavailable');
				return locate();
			}),
			skip: vi.fn(() => locate())
		},
		recover: {
			run: vi.fn((located) => {
				events.push('recover:run');
				return recover(located);
			}),
			skip: vi.fn((located) => recover(located))
		},
		filter: {
			run: vi.fn((recovered) => {
				events.push('filter:run');
				return filter(recovered);
			}),
			skip: vi.fn((recovered) => filter(recovered))
		},
		normalize: {
			run: vi.fn((filtered) => {
				events.push('normalize:run');
				return normalize(filtered);
			}),
			skip: vi.fn((filtered) => normalize(filtered))
		},
		export: {
			run: vi.fn((normalized) => {
				events.push('export:run');
				return exported(normalized);
			}),
			skip: vi.fn((normalized) => exported(normalized))
		}
	};
}

describe('RFC-2202 Story C retry, fallback, and cancellation policy', () => {
	test('falls back from a failed source to DOM and resumes at find only', async () => {
		const events: string[] = [];
		const ports = createPolicyPorts(events);
		const sources: readonly OrchestratorSource<Input>[] = [
			{
				id: 'api',
				run: async () => {
					events.push('api:source');
					throw new Error('api unavailable');
				}
			},
			{
				id: 'dom',
				run: async () => {
					events.push('dom:source');
					return { source: 'dom' };
				}
			}
		];

		const result = await runOrchestratorWithPolicy({ source: 'initial' }, ports, {
			sources,
			maxRetries: 0
		});

		expect(events).toEqual(['api:source', 'dom:source', 'find:run', 'recover:run', 'filter:run', 'normalize:run', 'export:run']);
		expect(result.output.payload.value).toEqual({ markdown: '# policy' });
		expect(ports.find.run).toHaveBeenCalledTimes(1);
		expect(ports.recover.run).toHaveBeenCalledTimes(1);
		expect(ports.filter.run).toHaveBeenCalledTimes(1);
	});

	test('retries only the failed find stage and records each attempt', async () => {
		const events: string[] = [];
		let failures = 2;
		const ports = createPolicyPorts(events, () => failures-- > 0);

		const result = await runOrchestratorWithPolicy({ source: 'schema' }, ports, {
			maxRetries: 2
		});

		expect(events).toEqual(['find:run', 'find:run', 'find:run', 'recover:run', 'filter:run', 'normalize:run', 'export:run']);
		expect(result.stages.find(stage => stage.stage === 'find')?.attempts.map(attempt => attempt.status)).toEqual([
			'failed', 'failed', 'succeeded'
		]);
		expect(ports.recover.run).toHaveBeenCalledTimes(1);
	});

	test('enforces the retry cap and does not invoke later stages after exhaustion', async () => {
		const events: string[] = [];
		const ports = createPolicyPorts(events, () => true);

		await expect(runOrchestratorWithPolicy({ source: 'schema' }, ports, {
			maxRetries: 1
		})).rejects.toThrow('find source unavailable');
		expect(ports.find.run).toHaveBeenCalledTimes(2);
		expect(ports.recover.run).toHaveBeenCalledTimes(0);
		expect(ports.filter.run).toHaveBeenCalledTimes(0);
	});

	test('honors AbortSignal before the first stage and between stage boundaries', async () => {
		const before = new AbortController();
		before.abort();
		const beforeEvents: string[] = [];
		const beforePorts = createPolicyPorts(beforeEvents);

		await expect(runOrchestratorWithPolicy({ source: 'fixture' }, beforePorts, {
			signal: before.signal
		})).rejects.toBeInstanceOf(OrchestratorAbortError);
		expect(beforePorts.find.run).toHaveBeenCalledTimes(0);

		const during = new AbortController();
		const duringEvents: string[] = [];
		const duringPorts = createPolicyPorts(duringEvents);
		vi.mocked(duringPorts.find.run).mockImplementation(() => {
			during.abort();
			duringEvents.push('find:run');
			return createLocatedContent(
				{ root: ROOT, titleRoot: null, relatedRoots: [], confidence: 1, evidence: ['policy-fixture'] },
				SOURCE
			);
		});

		await expect(runOrchestratorWithPolicy({ source: 'fixture' }, duringPorts, {
			signal: during.signal
		})).rejects.toBeInstanceOf(OrchestratorAbortError);
		expect(duringEvents).toEqual(['find:run']);
		expect(duringPorts.recover.run).toHaveBeenCalledTimes(0);
	});
});
