/**
 * RFC-6201 Store C — canonical recover stage runner/host contract.
 *
 * Fifth narrow batch of the Store C wiring migration: the recover stage is
 * no longer wired through the compat-style adapter factory
 * (the deleted compat adapter factory `createStagePorts`). This module owns the
 * explicit canonical stage contract for recover: a narrow host view (the
 * source document URL used to resolve recovered media URLs), a
 * purpose-built input view (only the fields the recovery sequence
 * consumes), and the full port semantics — `run` executes
 * `runRecoverPipeline` (metadata-block family, external footnote adoption,
 * footnote/callout/math/code/media recovery families, interleaved footnote
 * standardization) and wraps it in the canonical `RecoveredContent`
 * envelope with the ordered `changes` list, `skip` passes the located
 * content through untouched. The production path
 * (src/application/canonical-stage-execution.ts) calls this factory
 * directly; the bodies are the verbatim historical adapter wiring, so
 * behavior is unchanged.
 *
 * Module constraints:
 * - Depends only on the recover-stage pipeline module and the pure core
 *   pipeline contracts. No dependency on `src/application/*`, the
 *   extraction session, the deleted compat ports module, the pipeline adapter
 *   module, the pipeline runner, or any public facade.
 * - No host globals; the working clone, content root, and the narrow host
 *   view (source URL) are injected.
 */

import type { LocatedContent, RecoveredContent } from '../../core/pipeline/contracts';
import { createRecoveredContent } from '../../core/pipeline/contracts';
import { runRecoverPipeline, type RecoverPipelineInput } from './pipeline';

/**
 * Content element threaded through the middle stages. `null` when find
 * located no main content; structurally identical to the pipeline adapter's
 * `StageContentElement` but declared here so this module stays independent
 * of any compat ports module.
 */
export type RecoverStageContentElement = Element | null;

/**
 * Canonical recover stage host: the source document URL used to resolve
 * recovered media URLs (media base-URL policy owned by the recover
 * pipeline).
 */
export interface CanonicalRecoverStageHost {
	/** Source document URL used to resolve recovered media URLs. */
	readonly sourceUrl: string | undefined;
}

/**
 * Minimal explicit input the canonical recover stage consumes. This is the
 * stage-native view of the application attempt input, not an alias of the
 * application-layer attempt input: only the fields the recovery sequence
 * actually consumes.
 */
export type CanonicalRecoverStageInput = Omit<RecoverPipelineInput, 'sourceUrl'>;

/** The canonical recover stage port: `run` executes, `skip` passes through. */
export interface CanonicalRecoverStage {
	run(
		previous: LocatedContent<RecoverStageContentElement>
	): RecoveredContent<RecoverStageContentElement>;
	skip(
		previous: LocatedContent<RecoverStageContentElement>
	): RecoveredContent<RecoverStageContentElement>;
}

/**
 * Build the canonical recover stage port.
 *
 * Semantics frozen from the historical adapter:
 * - a null root produces the null-root passthrough envelope
 *   (`{ root: null, changes: [] }`) without touching the DOM;
 * - a located root runs the full recovery sequence
 *   (`runRecoverPipeline`, src/stages/recover/pipeline.ts) under the frozen
 *   profile-step order and emits the ordered `changes` list, writing
 *   recovered primary media resources into the engine-internal
 *   `mediaResourceBridge`;
 * - `skip` leaves the located content untouched and records no changes.
 *
 * Recovery errors propagate unchanged; no catching, retrying, or guessing a
 * fallback root (fail-closed).
 */
export function createCanonicalRecoverStage(
	host: CanonicalRecoverStageHost,
	input: CanonicalRecoverStageInput
): CanonicalRecoverStage {
	return {
		run: (previous) => {
			// RFC-6201 Story C: the full recover-step orchestration sequence
			// (metadata-block family, external footnote adoption, footnote/
			// callout/math/code/media recovery families, interleaved footnote
			// standardization) is owned by the recover-stage module
			// src/stages/recover/pipeline.ts; this contract only wires the
			// canonical RecoveredContent envelope.
			const contentElement = previous.payload.root;
			if (!contentElement) {
				return createRecoveredContent({ root: null, changes: [] }, previous);
			}
			const payload = runRecoverPipeline(contentElement, {
				clone: input.clone,
				metadata: input.metadata,
				profileStep: input.profileStep,
				mediaResourceBridge: input.mediaResourceBridge,
				sourceUrl: host.sourceUrl
			});

			return createRecoveredContent(payload, previous);
		},
		// Skipping recover leaves the located content untouched.
		skip: (previous) =>
			createRecoveredContent({ root: previous.payload.root, changes: [] }, previous)
	};
}
