import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	executeCanonicalStages,
	type CanonicalStageOrchestratorRunner,
	type CanonicalNormalizeStageFactory,
	type CanonicalExportStageFactory,
	type CanonicalFindStageFactory,
	type CanonicalFilterStageFactory,
	type CanonicalRecoverStageFactory
} from '../../src/application/canonical-stage-execution';
import type { PipelineAttemptInput, StageHost } from '../../src/stages/canonical-input';
import type { ExportedOutput } from '../../src/core/pipeline/contracts';
import type { OrchestratorResult } from '../../src/core/pipeline/orchestrator';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 Story C: canonical five-stage execution wiring as an explicit
 * application helper (src/application/canonical-stage-execution.ts).
 *
 * The tail of `ExtractionSession.runAttemptCanonical` — one call into the
 * unique five-stage orchestrator over the stage ports, the one-shot
 * cover-image commit, and the `output.payload.value` projection — moved into
 * a pure function over injected dependencies. These tests lock:
 *
 * - the session no longer wires the orchestrator inline (fail-closed);
 * - the helper is session-free, facade-free, and not part of the public API;
 * - the host surface is the minimal `StageHost` view (structural, closed);
 * - exactly one runner call with the composed canonical five ports;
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
	} satisfies ExportedOutput<CanonicalStageExport>,
	stages: [],
	timings: { find: 0, recover: 0, filter: 0, normalize: 0, export: 0 }
};

describe('RFC-6201 — canonical stage execution application helper', () => {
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
		// The helper wires the unique orchestrator; it owns no second pipeline
		// (single call site through the injected runner).
		expect(helper.match(/deps\.runStages\(/g)?.length).toBe(1);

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

	test('wiring: one runner call; all five ports come from the canonical stage factories, never from createStagePorts', () => {
		const host = makeHost();
		const input = makeInput(host);
		const runStages = vi.fn(
			(_input: PipelineAttemptInput, _ports: unknown): OrchestratorResult<CanonicalStageExport> =>
				OK_RESULT
		);
		const recoverStage: ReturnType<CanonicalRecoverStageFactory> = {
			run: vi.fn(),
			skip: vi.fn()
		};
		const normalizeStage: ReturnType<CanonicalNormalizeStageFactory> = {
			run: vi.fn(),
			skip: vi.fn()
		};
		const exportStage: ReturnType<CanonicalExportStageFactory> = {
			run: vi.fn(),
			skip: vi.fn()
		};
		const findStage: ReturnType<CanonicalFindStageFactory> = {
			run: vi.fn(),
			skip: vi.fn()
		};
		const filterStage: ReturnType<CanonicalFilterStageFactory> = {
			run: vi.fn(),
			skip: vi.fn()
		};
		const createNormalizeStage = vi.fn(
			(
				_host: Parameters<CanonicalNormalizeStageFactory>[0],
				_input: Parameters<CanonicalNormalizeStageFactory>[1]
			) => normalizeStage
		);
		const createExportStage = vi.fn(
			(
				_host: Parameters<CanonicalExportStageFactory>[0],
				_input: Parameters<CanonicalExportStageFactory>[1]
			) => exportStage
		);
		const createFindStage = vi.fn(
			(_host: Parameters<CanonicalFindStageFactory>[0]) => findStage
		);
		const createFilterStage = vi.fn(
			(
				_host: Parameters<CanonicalFilterStageFactory>[0],
				_input: Parameters<CanonicalFilterStageFactory>[1]
			) => filterStage
		);
		const createRecoverStage = vi.fn(
			(
				_host: Parameters<CanonicalRecoverStageFactory>[0],
				_input: Parameters<CanonicalRecoverStageFactory>[1]
			) => recoverStage
		);
		const runner: CanonicalStageOrchestratorRunner = runStages;
		const commit = vi.fn();

		const result = executeCanonicalStages(host, input, commit, {
			runStages: runner,
			createNormalizeStage,
			createExportStage,
			createFindStage,
			createFilterStage,
			createRecoverStage
		});

		expect(runStages).toHaveBeenCalledTimes(1);
		// The canonical normalize stage is built exactly once, from the
		// derived host mapping and the closed input view — never from the
		// stage-ports factory.
		expect(createNormalizeStage).toHaveBeenCalledTimes(1);
		const firstNormalizeCall = createNormalizeStage.mock.calls[0]!;
		const normalizeHost = firstNormalizeCall[0];
		const normalizeInput = firstNormalizeCall[1];
		expect(normalizeHost.sourceDoc).toBe(host.sourceDoc);
		expect(normalizeHost.doc).toBe(host.doc);
		expect(normalizeHost.debug).toBe(host.debug);
		expect(normalizeHost.effectiveUrl).toBe(host.options.url || host.doc.URL);
		expect(normalizeHost.sourceUrl).toBe(host.context.source.url);
		expect(normalizeInput.metadata).toBe(input.metadata);
		expect(normalizeInput.profileStep).toBe(input.profileStep);
		expect(normalizeInput.mediaResourceBridge).toBe(input.mediaResourceBridge);
		expect(normalizeInput.coverImage).toBe(input.coverImage);
		expect(normalizeInput.subProfile).toBeUndefined();

		// The canonical export stage is built exactly once, from the derived
		// host mapping and the closed input view — never from the stage-ports
		// factory. The profile input is pre-gated by the host profile flag.
		expect(createExportStage).toHaveBeenCalledTimes(1);
		const firstExportCall = createExportStage.mock.calls[0]!;
		const exportHost = firstExportCall[0];
		const exportInput = firstExportCall[1];
		expect(exportHost.doc).toBe(host.doc);
		expect(exportHost.debug).toBe(host.debug);
		expect(exportHost.profile).toBe(host.options.profile);
		expect(exportHost.effectiveUrl).toBe(host.options.url);
		expect(exportInput.metadata).toBe(input.metadata);
		expect(exportInput.startTime).toBe(input.startTime);
		expect(exportInput.removalSink).toBe(input.removalSink);
		expect(exportInput.profile).toBeUndefined();
		expect(exportInput.extractorStage).toBe(input.extractorStage);

		// The canonical filter stage is built exactly once, from the derived
		// host mapping (debug flag plus the effective URL) and the closed
		// input view — never from the stage-ports factory.
		expect(createFilterStage).toHaveBeenCalledTimes(1);
		const firstFilterCall = createFilterStage.mock.calls[0]!;
		const filterHost = firstFilterCall[0];
		const filterInput = firstFilterCall[1];
		expect(filterHost.debug).toBe(host.debug);
		expect(filterHost.url).toBe(host.options.url || host.doc.URL || '');
		expect(filterInput.clone).toBe(input.clone);
		expect(filterInput.options).toBe(input.options);
		expect(filterInput.metadata).toBe(input.metadata);
		expect(filterInput.smallImages).toBe(input.smallImages);
		expect(filterInput.removalSink).toBe(input.removalSink);
		expect(filterInput.profileStep).toBe(input.profileStep);

		// The canonical recover stage is built exactly once, from the derived
		// host mapping (source URL from the processing context) and the closed
		// input view — never from the stage-ports factory.
		expect(createRecoverStage).toHaveBeenCalledTimes(1);
		const firstRecoverCall = createRecoverStage.mock.calls[0]!;
		const recoverHost = firstRecoverCall[0];
		const recoverInput = firstRecoverCall[1];
		expect(recoverHost.sourceUrl).toBe(host.context.source.url);
		expect(recoverInput.clone).toBe(input.clone);
		expect(recoverInput.metadata).toBe(input.metadata);
		expect(recoverInput.profileStep).toBe(input.profileStep);
		expect(recoverInput.mediaResourceBridge).toBe(input.mediaResourceBridge);

		const [passedInput, passedPorts] = runStages.mock.calls[0]!;
		expect(passedInput).toBe(input);
		// The ports object handed to the orchestrator is the composition of
		// the canonical find, recover, filter, normalize, and export stages.
		expect((passedPorts as Record<string, unknown>).find).toBe(findStage);
		expect((passedPorts as Record<string, unknown>).recover).toBe(recoverStage);
		expect((passedPorts as Record<string, unknown>).filter).toBe(filterStage);
		expect((passedPorts as Record<string, unknown>).normalize).toBe(normalizeStage);
		expect((passedPorts as Record<string, unknown>).export).toBe(exportStage);
		expect(result).toBe(EXPORT);
	});

	test('commit: cover-image upgrade commits exactly once, only after the runner returned', () => {
		const host = makeHost();
		const input = makeInput(host);
		const commit = vi.fn();
		const runStages = vi.fn(
			(): OrchestratorResult<CanonicalStageExport> => OK_RESULT
		);

		executeCanonicalStages(host, input, commit, {
			runStages
		});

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

		expect(() =>
			executeCanonicalStages(host, input, commit, {
				runStages
			})
		).toThrow(error);
		expect(commit).not.toHaveBeenCalled();
	});

	test('defaults: production wiring uses the unique orchestrator and the five canonical stage factories', async () => {
		const helperSource = read('src/application/canonical-stage-execution.ts');
		expect(helperSource).toContain('runStages: runCanonicalStages');
		expect(helperSource).toContain('import { runOrchestrator');
		expect(helperSource).not.toContain('import { createStagePorts }');
		expect(helperSource).toContain('createNormalizeStage: createDefaultNormalizeStage');
		expect(helperSource).toContain('createCanonicalNormalizeStage');
		expect(helperSource).toContain('createExportStage: createDefaultExportStage');
		expect(helperSource).toContain('createCanonicalExportStage');
		expect(helperSource).toContain('createFindStage: createDefaultFindStage');
		expect(helperSource).toContain('createCanonicalFindStage');
		expect(helperSource).toContain('createFilterStage: createDefaultFilterStage');
		expect(helperSource).toContain('createCanonicalFilterStage');
		expect(helperSource).toContain('createRecoverStage: createDefaultRecoverStage');
		expect(helperSource).toContain('createCanonicalRecoverStage');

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
