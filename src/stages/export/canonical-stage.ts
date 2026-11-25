/**
 * RFC-6201 Store C — canonical export stage runner/host contract.
 *
 * Next narrow batch of the Store C wiring migration: the export stage is no
 * longer wired through the deleted compat-style adapter factory
 * (`createStagePorts`). This module owns the explicit canonical stage
 * contract for export: a narrow host view, a purpose-built input view (only
 * the fields the export sequence consumes), and the full port semantics —
 * `run` executes `runExportStagePipeline` over the normalized envelope (with
 * the null-root fallback payload), `skip` emits the sanitized-body fallback
 * result (legacy never skips). The production path
 * (src/application/canonical-stage-execution.ts) calls this factory
 * directly; the bodies are the verbatim historical adapter wiring, so
 * behavior is unchanged.
 *
 * Module constraints:
 * - Depends only on export-stage sibling modules, the canonical fallback
 *   builder, and the pure core pipeline contracts. No dependency on
 *   `src/application/*`, the extraction session, the deleted compat ports module, the
 *   pipeline adapter module, the pipeline runner, or any public facade.
 * - No host globals; documents, URLs, and the content root are injected.
 */

import type { CanonicalStageExport, CanonicalStageMetadata } from '../../application/contracts/canonical-extraction';
import type { ExportedOutput, NormalizedContent } from '../../core/pipeline/contracts';
import { createExportedOutput } from '../../core/pipeline/contracts';
import { buildCanonicalFallback } from '../canonical-fallback';
import { runExportStagePipeline, type ExportStageInput, type ExportStageHost } from './stage';

/**
 * Content element threaded into export. `null` when find located no main
 * content; structurally identical to the pipeline adapter's
 * `StageContentElement` but declared here so this module stays independent
 * of any compat ports module.
 */
export type ExportStageContentElement = Element | null;

/** Canonical export stage host: the working document, flags, effective URL. */
export type CanonicalExportStageHost = ExportStageHost & {
	/** Effective URL resolved from the host options; feeds the fallback. */
	readonly effectiveUrl: string | undefined;
};

/**
 * Minimal explicit input the canonical export stage consumes. This is the
 * stage-native view of the application attempt input, not an alias of the
 * application-layer attempt input: only the fields the export sequence
 * actually consumes. `profile` is expected to be pre-gated by the caller
 * (`doProfile ? input.profile : undefined`), mirroring the historical
 * adapter wiring.
 */
export type CanonicalExportStageInput = Omit<ExportStageInput, 'host'> & {
	/** Full canonical stage metadata; the fallback keeps the language field. */
	readonly metadata: CanonicalStageMetadata;
};

/** The canonical export stage port: `run` executes, `skip` falls back. */
export interface CanonicalExportStage {
	run(previous: NormalizedContent<ExportStageContentElement>): ExportedOutput<CanonicalStageExport>;
	skip(previous: NormalizedContent<ExportStageContentElement>): ExportedOutput<CanonicalStageExport>;
}

/**
 * Build the canonical export stage port.
 *
 * Semantics frozen from the historical adapter:
 * - a null root emits the canonical fallback payload
 *   (`buildCanonicalFallback`, src/stages/canonical-fallback.ts) without
 *   touching the DOM;
 * - a located root runs the canonical export payload assembly
 *   (`runExportStagePipeline`, src/stages/export/stage.ts) — sanitize,
 *   serialize, observability, extractor-stage merge;
 * - `skip` cannot serialize the content element; it emits the sanitized-body
 *   fallback result (legacy never skips).
 */
export function createCanonicalExportStage(
	host: CanonicalExportStageHost,
	input: CanonicalExportStageInput
): CanonicalExportStage {
	return {
		run: (previous) => {
			const mainContent = previous.payload.root;
			if (!mainContent) {
				// Nothing was located: emit the canonical fallback payload.
				return createExportedOutput(
					{
						format: 'canonical-stage',
						value: buildCanonicalFallback({
							doc: host.doc,
							effectiveUrl: host.effectiveUrl,
							metadata: input.metadata,
							startTime: input.startTime,
							extractorStage: input.extractorStage
						})
					},
					previous
				);
			}

			return createExportedOutput(
				{
					format: 'canonical-stage',
					value: runExportStagePipeline(mainContent as HTMLElement, {
						metadata: input.metadata,
						coverImage: input.coverImage,
						startTime: input.startTime,
						removalSink: input.removalSink,
						profile: input.profile,
						extractorStage: input.extractorStage,
						host: {
							doc: host.doc,
							debug: host.debug,
							profile: host.profile
						}
					})
				},
				previous
			);
		},
		skip: (previous) =>
			createExportedOutput(
				{
					format: 'canonical-stage',
					value: buildCanonicalFallback({
						doc: host.doc,
						effectiveUrl: host.effectiveUrl,
						metadata: input.metadata,
						startTime: input.startTime,
						extractorStage: input.extractorStage
					})
				},
				previous
			)
	};
}
