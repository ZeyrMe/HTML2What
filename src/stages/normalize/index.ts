/**
 * RFC-2201 Story B — `normalize` stage facade.
 *
 * Wraps one injected normalization operation (headings, code blocks, final
 * HTML standardization, …) into the `normalize` envelope defined by
 * RFC-2201 Story A. The facade owns only envelope concerns:
 * - runs `operation` with the filtered root (`previous.payload.root`)
 *   as-is — the working document is never cloned or copied here, and the
 *   returned `root` stays the node the operation hands back;
 * - accumulates diagnostics as `previous.diagnostics` followed by this
 *   stage's entries, in a fresh array: upstream envelopes and their arrays
 *   are never mutated or frozen in place;
 * - inherits `source` from the predecessor envelope via the contracts
 *   factory, keeping the provenance chain stable;
 * - carries no normalization algorithm. Story B keeps the existing
 *   standardization code untouched; operations are injected by the
 *   orchestrator. (P3 will replace the serialized payload with a Profile.)
 *
 * Module constraints:
 * - Depends only on `src/core/pipeline/contracts.ts`; no other stage,
 *   extractor, exporter, or concrete DOM implementation is imported.
 * - No host globals (`window`, `document`); the root element is always the
 *   injected predecessor payload.
 */

import {
	createNormalizedContent,
	type FilteredContent,
	type NormalizedContent,
	type NormalizedPayload,
	type StageDiagnostic
} from '../../core/pipeline/contracts';

/**
 * Run the `normalize` stage: hand the filtered root to `operation` and wrap
 * its normalized payload into a frozen `NormalizedContent` envelope tagged
 * with `stage: 'normalize'`, accumulated diagnostics, and the inherited
 * source.
 */
export function runNormalizeStage<E>(
	previous: FilteredContent<E>,
	operation: (root: E) => NormalizedPayload<E>,
	diagnostics: readonly StageDiagnostic[] = []
): NormalizedContent<E> {
	const payload = operation(previous.payload.root);
	return createNormalizedContent(payload, previous, previous.diagnostics.concat(diagnostics));
}
