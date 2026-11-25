/**
 * RFC-7401: canonical five-stage execution wiring as an explicit
 * application helper.
 *
 * The wiring historically lived inline at the tail of the canonical attempt
 * body (`runAttemptCanonical` on the application session): hand the closed
 * `PipelineAttemptInput` to the single five-stage core orchestrator together
 * with the five canonical stage ports (find, recover, filter, normalize,
 * export), commit the cover-image upgrade exactly once after the orchestrated
 * attempt returns, and return the canonical export payload value.
 *
 * RFC-7401 removed the per-stage factory injection layer: the helper now
 * calls the five canonical stage factories directly. The only remaining
 * (optional) test seam is the `runStages` runner override, which defaults to
 * the unique `runOrchestrator`. Behavior is unchanged — same single
 * orchestrator call, same canonical stage composition, same one-shot commit
 * timing, same payload projection. Errors propagate unchanged to the
 * caller's canonical error recovery (`canonical-error-recovery.ts`);
 * nothing here catches, retries, or falls back. No stage logic, no
 * compatibility aliases, no second export contract.
 *
 * All host and dependency access is injected; the helper imports no
 * extraction session, legacy response type, or public facade.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { PipelineAttemptInput, StageContentElement, StageHost } from '../stages/canonical-input';
import {
	createCanonicalNormalizeStage
} from '../stages/normalize/canonical-stage';
import type { NormalizeStageHost } from '../stages/normalize/stage';
import { createCanonicalExportStage } from '../stages/export/canonical-stage';
import { createCanonicalFindStage } from '../stages/find/canonical-stage';
import { createCanonicalFilterStage } from '../stages/filter/canonical-stage';
import { createCanonicalRecoverStage } from '../stages/recover/canonical-stage';
import { runOrchestrator, type OrchestratorResult } from '../core/pipeline/orchestrator';

/** Orchestrator runner: same signature as the unique `runOrchestrator`. */
export type CanonicalStageOrchestratorRunner = typeof runOrchestrator<
	PipelineAttemptInput,
	StageContentElement,
	CanonicalStageExport
>;

/**
 * Minimal explicit dependencies the execution helper needs beyond the host:
 * one optional orchestrator runner override. Injectable for contract tests;
 * defaults to the single production orchestrator (`runOrchestrator`).
 */
export interface CanonicalStageExecutionDeps {
	/** The unique five-stage orchestrator (`src/core/pipeline/orchestrator.ts`). */
	readonly runStages?: CanonicalStageOrchestratorRunner;
}

/**
 * Execute one orchestrated canonical attempt.
 *
 * Semantics frozen from the inline wiring:
 * - exactly one runner call over the composed five ports (the canonical
 *   find, recover, filter, normalize, and export stages, built directly by
 *   the five canonical stage factories) — the fixed five-stage order (find →
 *   recover → filter → normalize → export) with no skip directives and no
 *   observer;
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
	deps: CanonicalStageExecutionDeps = {}
): CanonicalStageExport {
	// The normalize port is built by the canonical normalize stage factory
	// directly (same host mapping and input view the historical adapter
	// used).
	const normalizeHost: NormalizeStageHost = {
		sourceDoc: host.sourceDoc,
		doc: host.doc,
		debug: host.debug,
		effectiveUrl: host.options.url || host.doc.URL,
		sourceUrl: host.context.source.url
	};
	const normalize = createCanonicalNormalizeStage(normalizeHost, {
		metadata: input.metadata,
		profileStep: input.profileStep,
		subProfile: input.doProfile ? input.profile : undefined,
		mediaResourceBridge: input.mediaResourceBridge,
		coverImage: input.coverImage
	});
	// The find port is built by the canonical find stage factory directly
	// (same host mapping the historical adapter used — debug flag plus the
	// source reference derived from the processing context).
	const findStage = createCanonicalFindStage({
		debug: host.debug,
		source: {
			id: host.context.source.url ?? 'no-url',
			kind: host.context.source.urlSource
		}
	});
	// The export port is built by the canonical export stage factory directly
	// (same host mapping and input view the historical adapter used).
	const exportStage = createCanonicalExportStage(
		{
			doc: input.options.domRules ? input.clone : host.doc,
			debug: host.debug,
			profile: host.options.profile,
			effectiveUrl: host.options.url
		},
		{
			metadata: input.metadata,
			coverImage: input.coverImage,
			startTime: input.startTime,
			removalSink: input.removalSink,
			profile: host.options.profile ? input.profile : undefined,
			extractorStage: input.extractorStage
		}
	);
	// The filter port is built by the canonical filter stage factory directly
	// (same host mapping the historical adapter used — debug flag plus the
	// effective URL resolved from the host options or the working document).
	const filterStage = createCanonicalFilterStage(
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
	// The recover port is built by the canonical recover stage factory
	// directly (same host mapping the historical adapter used — the source
	// URL from the processing context).
	const recoverStage = createCanonicalRecoverStage(
		{ sourceUrl: host.context.source.url },
		{
			clone: input.clone,
			metadata: input.metadata,
			profileStep: input.profileStep,
			mediaResourceBridge: input.mediaResourceBridge
		}
	);
	const runStages: CanonicalStageOrchestratorRunner = deps.runStages ?? runOrchestrator;
	const orchestrated: OrchestratorResult<CanonicalStageExport> = runStages(input, {
		find: findStage,
		recover: recoverStage,
		filter: filterStage,
		normalize,
		export: exportStage
	});
	commitCoverImageUpgrade();
	return orchestrated.output.payload.value;
}
