/**
 * RFC-6201 Story C: canonical five-stage execution wiring as an explicit
 * application helper.
 *
 * The wiring historically lived inline at the tail of the canonical attempt
 * body (`runAttemptCanonical` on the application session): hand the closed
 * `PipelineAttemptInput` to the single five-stage core orchestrator together
 * with the five canonical stage ports (find, recover, filter, normalize,
 * export), commit the cover-image
 * upgrade exactly once after the orchestrated attempt returns, and return the
 * canonical export payload value.
 *
 * The helper is a verbatim restructuring of that wiring — same single
 * orchestrator call, same canonical stage composition, same one-shot commit
 * timing, same
 * payload projection — so behavior is unchanged. Errors propagate unchanged
 * to the caller's canonical error recovery (`canonical-error-recovery.ts`);
 * nothing here catches, retries, or falls back. No stage logic, no
 * compatibility aliases, no second export contract.
 *
 * All host and dependency access is injected; the helper imports no
 * extraction session, legacy response type, or public facade.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { PipelineAttemptInput, StageContentElement, StageHost } from '../stages/ports';
import {
	createCanonicalNormalizeStage
} from '../stages/normalize/canonical-stage';
import type { NormalizeStageHost } from '../stages/normalize/stage';
import { createCanonicalExportStage } from '../stages/export/canonical-stage';
import { createCanonicalFindStage } from '../stages/find/canonical-stage';
import { createCanonicalFilterStage } from '../stages/filter/canonical-stage';
import { createCanonicalRecoverStage } from '../stages/recover/canonical-stage';
import { runOrchestrator, type OrchestratorPorts, type OrchestratorResult } from '../core/pipeline/orchestrator';

const runCanonicalStages: CanonicalStageOrchestratorRunner = runOrchestrator;
const createDefaultNormalizeStage: CanonicalNormalizeStageFactory = createCanonicalNormalizeStage;
const createDefaultExportStage: CanonicalExportStageFactory = createCanonicalExportStage;
const createDefaultFindStage: CanonicalFindStageFactory = createCanonicalFindStage;
const createDefaultFilterStage: CanonicalFilterStageFactory = createCanonicalFilterStage;
const createDefaultRecoverStage: CanonicalRecoverStageFactory = createCanonicalRecoverStage;

/** Orchestrator runner: same signature as the unique `runOrchestrator`. */
export type CanonicalStageOrchestratorRunner = typeof runOrchestrator<
	PipelineAttemptInput,
	StageContentElement,
	CanonicalStageExport
>;

/**
 * Canonical normalize stage factory: same signature as the unique
 * `createCanonicalNormalizeStage` (src/stages/normalize/canonical-stage.ts).
 */
export type CanonicalNormalizeStageFactory = typeof createCanonicalNormalizeStage;

/**
 * Canonical export stage factory: same signature as the unique
 * `createCanonicalExportStage` (src/stages/export/canonical-stage.ts).
 */
export type CanonicalExportStageFactory = typeof createCanonicalExportStage;

/**
 * Canonical find stage factory: same signature as the unique
 * `createCanonicalFindStage` (src/stages/find/canonical-stage.ts).
 */
export type CanonicalFindStageFactory = typeof createCanonicalFindStage;

/**
 * Canonical filter stage factory: same signature as the unique
 * `createCanonicalFilterStage` (src/stages/filter/canonical-stage.ts).
 */
export type CanonicalFilterStageFactory = typeof createCanonicalFilterStage;

/**
 * Canonical recover stage factory: same signature as the unique
 * `createCanonicalRecoverStage` (src/stages/recover/canonical-stage.ts).
 */
export type CanonicalRecoverStageFactory = typeof createCanonicalRecoverStage;

/**
 * Minimal explicit dependencies the execution helper needs beyond the host:
 * the orchestrator runner and the five canonical stage factories.
 * Injectable for contract tests; all default to the single production
 * implementations.
 */
export interface CanonicalStageExecutionDeps {
	/** The unique five-stage orchestrator (`src/core/pipeline/orchestrator.ts`). */
	readonly runStages: CanonicalStageOrchestratorRunner;
	/**
	 * The unique canonical normalize stage factory
	 * (`src/stages/normalize/canonical-stage.ts`). Defaults to the production
	 * implementation; the normalize port is never taken from
	 * `createStagePorts`.
	 */
	readonly createNormalizeStage?: CanonicalNormalizeStageFactory;
	/**
	 * The unique canonical export stage factory
	 * (`src/stages/export/canonical-stage.ts`). Defaults to the production
	 * implementation; the export port is never taken from
	 * `createStagePorts`.
	 */
	readonly createExportStage?: CanonicalExportStageFactory;
	/**
	 * The unique canonical find stage factory
	 * (`src/stages/find/canonical-stage.ts`). Defaults to the production
	 * implementation; the find port is never taken from `createStagePorts`.
	 */
	readonly createFindStage?: CanonicalFindStageFactory;
	/**
	 * The unique canonical filter stage factory
	 * (`src/stages/filter/canonical-stage.ts`). Defaults to the production
	 * implementation; the filter port is never taken from `createStagePorts`.
	 */
	readonly createFilterStage?: CanonicalFilterStageFactory;
	/**
	 * The unique canonical recover stage factory
	 * (`src/stages/recover/canonical-stage.ts`). Defaults to the production
	 * implementation; the recover port is never taken from
	 * `createStagePorts`.
	 */
	readonly createRecoverStage?: CanonicalRecoverStageFactory;
}

/**
 * Execute one orchestrated canonical attempt.
 *
 * Semantics frozen from the inline wiring:
 * - exactly one `runStages` call over the composed five ports (the canonical
 *   find, recover, filter, normalize, and export stages) — the fixed five-stage order (find → recover → filter →
 *   normalize → export) with no skip directives and no observer;
 * - the cover-image upgrade commits exactly once, only after the orchestrator
 *   returned successfully (never on the throw path);
 * - the return value is the orchestrated export payload value
 *   (`orchestrated.output.payload.value`), verbatim.
 *
 * Orchestrator/stage errors propagate unchanged; the caller's canonical
 * error recovery handles them.
 */
export function executeCanonicalStages(
	host: StageHost,
	input: PipelineAttemptInput,
	commitCoverImageUpgrade: () => void,
	deps: CanonicalStageExecutionDeps = {
		runStages: runCanonicalStages,
		createNormalizeStage: createDefaultNormalizeStage,
		createExportStage: createDefaultExportStage,
		createFindStage: createDefaultFindStage,
		createFilterStage: createDefaultFilterStage,
		createRecoverStage: createDefaultRecoverStage
	}
): CanonicalStageExport {
	// RFC-6201 Store C first narrow batch: the normalize port is built by the
	// canonical normalize stage factory directly (same host mapping and input
	// view the historical adapter used), never forwarded through
	// `createStagePorts`.
	const normalizeHost: NormalizeStageHost = {
		sourceDoc: host.sourceDoc,
		doc: host.doc,
		debug: host.debug,
		effectiveUrl: host.options.url || host.doc.URL,
		sourceUrl: host.context.source.url
	};
	const normalize = (deps.createNormalizeStage ?? createDefaultNormalizeStage)(normalizeHost, {
		metadata: input.metadata,
		profileStep: input.profileStep,
		subProfile: input.doProfile ? input.profile : undefined,
		mediaResourceBridge: input.mediaResourceBridge,
		coverImage: input.coverImage
	});
	// RFC-6201 Store C third narrow batch: the find port is built by the
	// canonical find stage factory directly (same host mapping the historical
	// adapter used — debug flag plus the source reference derived from the
	// processing context), never forwarded through `createStagePorts`.
	const findStage = (deps.createFindStage ?? createDefaultFindStage)({
		debug: host.debug,
		source: {
			id: host.context.source.url ?? 'no-url',
			kind: host.context.source.urlSource
		}
	});
	// RFC-6201 Store C next narrow batch: the export port is built by the
	// canonical export stage factory directly (same host mapping and input
	// view the historical adapter used), never forwarded through
	// `createStagePorts`.
	const exportStage = (deps.createExportStage ?? createDefaultExportStage)(
		{
			doc: host.doc,
			debug: host.debug,
			profile: host.options.profile,
			effectiveUrl: host.options.url
		},
		{
			metadata: input.metadata,
			startTime: input.startTime,
			removalSink: input.removalSink,
			profile: host.options.profile ? input.profile : undefined,
			extractorStage: input.extractorStage
		}
	);
	// RFC-6201 Store C fourth narrow batch: the filter port is built by the
	// canonical filter stage factory directly (same host mapping the
	// historical adapter used — debug flag plus the effective URL resolved
	// from the host options or the working document), never forwarded
	// through `createStagePorts`.
	const filterStage = (deps.createFilterStage ?? createDefaultFilterStage)(
		{ debug: host.debug, url: host.options.url || host.doc.URL || '' },
		{
			clone: input.clone,
			options: input.options,
			metadata: input.metadata,
			smallImages: input.smallImages,
			removalSink: input.removalSink,
			profileStep: input.profileStep
		}
	);
	// RFC-6201 Store C fifth narrow batch: the recover port is built by the
	// canonical recover stage factory directly (same host mapping the
	// historical adapter used — the source URL from the processing
	// context), never forwarded through `createStagePorts`.
	const recoverStage = (deps.createRecoverStage ?? createDefaultRecoverStage)(
		{ sourceUrl: host.context.source.url },
		{
			clone: input.clone,
			metadata: input.metadata,
			profileStep: input.profileStep,
			mediaResourceBridge: input.mediaResourceBridge
		}
	);
	const orchestrated: OrchestratorResult<CanonicalStageExport> = deps.runStages(input, {
		find: findStage,
		recover: recoverStage,
		filter: filterStage,
		normalize,
		export: exportStage
	});
	commitCoverImageUpgrade();
	return orchestrated.output.payload.value;
}

/** Exported for contract tests that need the port type shape; not public API. */
export type CanonicalStagePorts = OrchestratorPorts<
	PipelineAttemptInput,
	StageContentElement,
	CanonicalStageExport
>;
