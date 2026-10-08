import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	executeCanonicalStages,
	type CanonicalStageOrchestratorRunner
} from '../../src/application/canonical-stage-execution';
import type { PipelineAttemptInput, StageHost } from '../../src/stages/canonical-input';
import type { OrchestratorResult } from '../../src/core/pipeline/orchestrator';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

/**
 * RFC-7401: canonical five-stage execution application helper
 * (src/application/canonical-stage-execution.ts).
 *
 * The per-stage factory injection layer is gone: the helper calls the five
 * canonical stage factories directly, and the only remaining test seam is
 * the optional `runStages` runner override (default `runOrchestrator`).
 * These tests lock:
 *
 * - the session no longer wires the orchestrator inline (fail-closed);
 * - the helper is session-free, facade-free, and not part of the public API;
 * - the helper no longer carries factory injection types or default aliases;
 * - exactly one runner call over the five real canonical ports;
 * - the cover-image upgrade commits exactly once, only after success;
 * - orchestrator errors propagate unchanged and never commit;
 * - the return value is the orchestrated payload value, verbatim.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

const HOST_URL = 'https://example.test/canonical-stage-execution';

function makeHost(): StageHost {
	const doc = parseDocument('<!doctype html><html><body><p>words</p></body></html>', HOST_URL);
	return {
		debug: false,
		doc,
		sourceDoc: doc,
		context: {
			source: { url: HOST_URL, urlSource: 'explicit' }
		} as StageHost['context'],
		options: { url: HOST_URL, profile: false }
	};
}

function makeInput(host: StageHost): PipelineAttemptInput {
	return {
		clone: host.doc,
		options: { url: HOST_URL } as PipelineAttemptInput['options'],
		metadata: {
			title: 'T',
			description: 'D',
			author: 'a',
			published: 'p',
			site: 's',
			language: 'en',
			image: ''
		},
		schemaOrgData: undefined,
		smallImages: new Set<string>(),
		removalSink: createRemovalDiagnosticsSink(false),
		profileStep: <T,>(_name: string, fn: () => T): T => fn(),
		profile: {},
		doProfile: false,
		startTime: Date.now(),
		coverImage: { current: '' },
		extractorStage: undefined,
		mediaResourceBridge: { inputs: [] },
		log: () => {}
	};
}

const EXPORT: CanonicalStageExport = {
	contentHtml: '<p>words</p>',
	metadata: {
		title: 'T',
		description: 'D',
		author: 'a',
		published: 'p',
		site: 's',
		language: 'en'
	},
	observability: { wordCount: 1, parseMs: 0 }
} as CanonicalStageExport;

const OK_RESULT: OrchestratorResult<CanonicalStageExport> = {
	output: {
		stage: 'export',
		payload: { format: 'html', value: EXPORT },
		diagnostics: [],
		source: { id: HOST_URL, kind: 'explicit' }
	},
	stages: [],
	timings: { find: 0, recover: 0, filter: 0, normalize: 0, export: 0 }
};

describe('RFC-7401 — canonical stage execution application helper', () => {
	test('fail-closed: the runtime host layer no longer wires the orchestrator inline', () => {
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).not.toMatch(/\brunOrchestrator\(/);
		expect(hosts).not.toMatch(/\bcreateStagePorts\(/);
		expect(hosts).not.toContain('output.payload.value');
		expect(hosts).not.toContain('.commitCoverImageUpgrade()');
		expect(hosts).toContain('executeCanonicalAttempt(');
		const attempt = read('src/application/canonical-attempt-execution.ts');
		expect(attempt).toContain('executeCanonicalStages(');
	});

	test('fail-closed: helper is session-free, facade-free, and not part of the public API', () => {
		const helper = read('src/application/canonical-stage-execution.ts');
		expect(helper).toContain('export function executeCanonicalStages');
		expect(helper).toContain('export interface CanonicalStageExecutionDeps');
		expect(helper).not.toContain('ExtractionSession');
		expect(helper).not.toContain("from './extraction-session'");
		expect(helper).not.toContain('DefuddleResponse');
		expect(helper).not.toMatch(/from '\.\.\/(?:public|api)\//);
		// The helper wires the unique orchestrator exactly once, through the
		// single optional runner seam.
		expect(helper.match(/\brunStages\(/g)?.length).toBe(1);
		// RFC-7401: the factory injection layer is gone — no factory types,
		// no factory deps, no default aliases, no ports projection type.
		expect(helper).not.toMatch(/Canonical(?:Find|Recover|Filter|Normalize|Export)StageFactory/);
		expect(helper).not.toContain('CanonicalStagePorts');
		expect(helper).not.toMatch(/createDefault(?:Find|Recover|Filter|Normalize|Export)Stage/);

		for (const entry of [
			'src/node.ts',
			'src/browser.ts',
			'src/api/index.ts',
			'src/api/read.ts',
			'src/api/contracts.ts'
		]) {
			const source = read(entry);
			expect(source).not.toContain('canonical-stage-execution');
			expect(source).not.toContain('executeCanonicalStages');
		}
	});

	test('wiring: exactly one runner call over the input, and the payload value is returned verbatim', () => {
		const host = makeHost();
		const input = makeInput(host);
		const runStages: CanonicalStageOrchestratorRunner = vi.fn(
			(_input: PipelineAttemptInput, _ports: unknown): OrchestratorResult<CanonicalStageExport> =>
				OK_RESULT
		);
		const commit = vi.fn();

		const result = executeCanonicalStages(host, input, commit, { runStages });

		expect(runStages).toHaveBeenCalledTimes(1);
		const [passedInput, passedPorts] = (runStages as ReturnType<typeof vi.fn>).mock.calls[0]!;
		expect(passedInput).toBe(input);
		// The ports object handed to the orchestrator carries all five
		// canonical stages built directly by the production factories.
		const ports = passedPorts as Record<string, { run: unknown; skip: unknown }>;
		for (const stageName of ['find', 'recover', 'filter', 'normalize', 'export'] as const) {
			expect(ports[stageName]).toBeDefined();
			expect(typeof ports[stageName]!.run).toBe('function');
		}
		expect(result).toBe(EXPORT);
	});

	test('commit: cover-image upgrade commits exactly once, only after the runner returned', () => {
		const host = makeHost();
		const input = makeInput(host);
		const commit = vi.fn();
		const runStages = vi.fn((): OrchestratorResult<CanonicalStageExport> => OK_RESULT);

		executeCanonicalStages(host, input, commit, { runStages });

		expect(commit).toHaveBeenCalledTimes(1);
		// Commit happens after the runner returned.
		expect(commit.mock.invocationCallOrder[0] ?? 0).toBeGreaterThan(
			runStages.mock.invocationCallOrder[0] ?? 0
		);
	});

	test('errors: orchestrator failures propagate unchanged and never commit', () => {
		const host = makeHost();
		const input = makeInput(host);
		const commit = vi.fn();
		const error = new Error('stage boom');
		const runStages = vi.fn((): OrchestratorResult<CanonicalStageExport> => {
			throw error;
		});

		expect(() => executeCanonicalStages(host, input, commit, { runStages })).toThrow(error);
		expect(commit).not.toHaveBeenCalled();
	});

	test('defaults: production wiring uses the unique orchestrator and the five canonical stage factories', async () => {
		const helperSource = read('src/application/canonical-stage-execution.ts');
		expect(helperSource).toContain('import { runOrchestrator');
		expect(helperSource).toContain('deps.runStages ?? runOrchestrator');
		expect(helperSource).not.toContain('import { createStagePorts }');
		expect(helperSource).toContain('createCanonicalNormalizeStage(');
		expect(helperSource).toContain('createCanonicalExportStage(');
		expect(helperSource).toContain('createCanonicalFindStage(');
		expect(helperSource).toContain('createCanonicalFilterStage(');
		expect(helperSource).toContain('createCanonicalRecoverStage(');

		const orchestrator = await import('../../src/core/pipeline/orchestrator');
		const normalizeStage = await import('../../src/stages/normalize/canonical-stage');
		const exportStage = await import('../../src/stages/export/canonical-stage');
		const findStage = await import('../../src/stages/find/canonical-stage');
		const filterStage = await import('../../src/stages/filter/canonical-stage');
		const recoverStage = await import('../../src/stages/recover/canonical-stage');
		expect(typeof orchestrator.runOrchestrator).toBe('function');
		expect(typeof normalizeStage.createCanonicalNormalizeStage).toBe('function');
		expect(typeof exportStage.createCanonicalExportStage).toBe('function');
		expect(typeof findStage.createCanonicalFindStage).toBe('function');
		expect(typeof filterStage.createCanonicalFilterStage).toBe('function');
		expect(typeof recoverStage.createCanonicalRecoverStage).toBe('function');
	});

	test('integration smoke: the runtime host path runs the real pipeline through the helper', async () => {
		const { prepareExtractionRuntime } = await import('../../src/application/runtime');
		const { runCanonicalAttemptOnRuntime } = await import('../../src/application/runtime-hosts');
		const doc = parseDocument(
			'<!doctype html><html><head><title>t</title></head><body><article><p>hello world of content here</p></article></body></html>',
			HOST_URL
		);
		const runtime = prepareExtractionRuntime(doc, { url: HOST_URL });
		const result = runCanonicalAttemptOnRuntime(runtime);
		expect(result.contentHtml).toContain('hello world');
	});
});
