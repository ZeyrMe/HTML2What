/**
 * RFC-6201 Store C — canonical normalize stage runner/host contract.
 *
 * First narrow batch of the Store C wiring migration: the normalize stage is
 * no longer wired through the compat-style adapter factory
 * (the deleted compat adapter factory `createStagePorts`). This module owns the explicit
 * canonical stage contract for normalize: a narrow host view
 * (`NormalizeStageHost` from ./stage), a purpose-built input view (only the
 * fields the normalize sequence consumes), and the full port semantics —
 * `run` executes `runNormalizePipeline` over the filtered envelope (with the
 * null-root passthrough envelope), `skip` passes the filtered content
 * through untouched. The production path
 * (src/application/canonical-stage-execution.ts) calls this factory
 * directly; the bodies are the verbatim historical adapter wiring, so
 * behavior is unchanged.
 *
 * Module constraints:
 * - Depends only on the normalize-stage pipeline module and the pure core
 *   pipeline contracts. No dependency on `src/application/*`, the
 *   extraction session, the deleted compat ports module, the pipeline adapter module,
 *   the pipeline runner, or any public facade.
 * - No host globals; documents, URLs, and the content root are injected.
 */

import type { FilteredContent, NormalizedContent } from '../../core/pipeline/contracts';
import { createNormalizedContent } from '../../core/pipeline/contracts';
import { runNormalizePipeline, type NormalizePipelineInput, type NormalizeStageHost } from './stage';

/**
 * Content element threaded through the middle stages. `null` when find
 * located no main content; structurally identical to the pipeline adapter's
 * `StageContentElement` but declared here so this module stays independent
 * of any compat ports module.
 */
export type NormalizeStageContentElement = Element | null;

/**
 * Minimal explicit input the canonical normalize stage consumes. This is the
 * stage-native view of the application attempt input (`Omit` of the pipeline
 * input's host), not an alias of the application-layer attempt input.
 */
export type CanonicalNormalizeStageInput = Omit<NormalizePipelineInput, 'host'>;

/** The canonical normalize stage port: `run` executes, `skip` passes through. */
export interface CanonicalNormalizeStage {
	run(previous: FilteredContent<NormalizeStageContentElement>): NormalizedContent<NormalizeStageContentElement>;
	skip(previous: FilteredContent<NormalizeStageContentElement>): NormalizedContent<NormalizeStageContentElement>;
}

/**
 * Build the canonical normalize stage port.
 *
 * Semantics frozen from the historical adapter:
 * - a null root produces the null-root passthrough envelope
 *   (`{ root: null, html: '' }`) without touching the DOM;
 * - a located root runs the full normalize sequence
 *   (`runNormalizePipeline`, src/stages/normalize/stage.ts);
 * - `skip` leaves the filtered content untouched and serializes nothing
 *   (`html: ''`). Both are total functions; they never throw for
 *   well-formed envelopes.
 */
export function createCanonicalNormalizeStage(
	host: NormalizeStageHost,
	input: CanonicalNormalizeStageInput
): CanonicalNormalizeStage {
	return {
		run: (previous) => {
			const contentElement = previous.payload.root;
			if (!contentElement) {
				return createNormalizedContent({ root: null, html: '' }, previous);
			}

			const payload = runNormalizePipeline(contentElement, {
				metadata: input.metadata,
				profileStep: input.profileStep,
				subProfile: input.subProfile,
				mediaResourceBridge: input.mediaResourceBridge,
				coverImage: input.coverImage,
				host
			});

			return createNormalizedContent(payload, previous);
		},
		skip: (previous) =>
			createNormalizedContent({ root: previous.payload.root, html: '' }, previous)
	};
}
