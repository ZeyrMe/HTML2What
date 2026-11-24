/**
 * RFC-6201 Store C — canonical filter stage runner/host contract.
 *
 * Fourth narrow batch of the Store C wiring migration: the filter stage is
 * no longer wired through the compat-style adapter factory
 * (the deleted compat adapter factory `createStagePorts`). This module owns the explicit
 * canonical stage contract for filter: a narrow host view
 * (`FilterPipelineHost` from ./pipeline — the debug flag plus the effective
 * URL the historical adapter resolved from its host), a purpose-built input
 * view (only the fields the removal sequence consumes), and the full port
 * semantics — `run` executes `runFilterPipeline` over the recovered
 * envelope (with the null-root passthrough envelope), `skip` passes the
 * recovered content through untouched. The production path
 * (src/application/canonical-stage-execution.ts) calls this factory
 * directly; the bodies are the verbatim historical adapter wiring, so
 * behavior is unchanged.
 *
 * Module constraints:
 * - Depends only on the filter-stage pipeline module and the pure core
 *   pipeline contracts. No dependency on `src/application/*`, the
 *   extraction session, the deleted compat ports module, the pipeline adapter module,
 *   the pipeline runner, or any public facade.
 * - No host globals; the working clone, content root, and the narrow host
 *   view (debug flag, effective URL) are injected.
 */

import type { FilteredContent, RecoveredContent } from '../../core/pipeline/contracts';
import { createFilteredContent } from '../../core/pipeline/contracts';
import { removeRuleElements } from './rule-selectors';
import { runFilterPipeline, type FilterPipelineHost, type FilterPipelineInput } from './pipeline';

/**
 * Content element threaded through the middle stages. `null` when find
 * located no main content; structurally identical to the pipeline adapter's
 * `StageContentElement` but declared here so this module stays independent
 * of any compat ports module.
 */
export type FilterStageContentElement = Element | null;

/**
 * Minimal explicit input the canonical filter stage consumes. This is the
 * stage-native view of the application attempt input (the pipeline input
 * minus its host), not an alias of the application-layer attempt input.
 */
export type CanonicalFilterStageInput = Omit<FilterPipelineInput, 'host'>;

/** The canonical filter stage port: `run` executes, `skip` passes through. */
export interface CanonicalFilterStage {
	run(
		previous: RecoveredContent<FilterStageContentElement>
	): FilteredContent<FilterStageContentElement>;
	skip(
		previous: RecoveredContent<FilterStageContentElement>
	): FilteredContent<FilterStageContentElement>;
}

/**
 * Build the canonical filter stage port.
 *
 * Semantics frozen from the historical adapter:
 * - a null root produces the null-root passthrough envelope
 *   (`{ root: null, removedCount: 0 }`) without touching the DOM and
 *   without reading the sink;
 * - a located root runs the full removal sequence
 *   (`runFilterPipeline`, src/stages/filter/pipeline.ts) and reports the
 *   removal-sink delta of this run as `removedCount`;
 * - `skip` leaves the recovered content untouched and records no removals
 *   (`removedCount: 0`). Both are total functions; they never throw for
 *   well-formed envelopes.
 */
export function createCanonicalFilterStage(
	host: FilterPipelineHost,
	input: CanonicalFilterStageInput
): CanonicalFilterStage {
	return {
		run: (previous) => {
			const contentElement = previous.payload.root;
			if (!contentElement) {
				if (input.options.domRules) removeRuleElements(input.clone, null, input.options.domRules.remove, input.removalSink);
				return createFilteredContent({ root: null, removedCount: 0 }, previous);
			}

			const payload = runFilterPipeline(contentElement, {
				clone: input.clone,
				options: input.options,
				metadata: input.metadata,
				smallImages: input.smallImages,
				removalSink: input.removalSink,
				profileStep: input.profileStep,
				host
			});

			return createFilteredContent(payload, previous);
		},
		skip: (previous) =>
			createFilteredContent({ root: previous.payload.root, removedCount: 0 }, previous)
	};
}
