/**
 * RFC-2201 Story B — `filter` stage facade.
 *
 * Wraps one injected filtering operation (clutter removal, scoring, content
 * patterns, …) into the `filter` envelope defined by RFC-2201 Story A.
 * The facade owns only envelope concerns:
 * - runs `operation` with the recovered root (`previous.payload.root`)
 *   as-is — the working document is never cloned or copied here, and the
 *   returned `root` stays the node the operation hands back;
 * - accumulates diagnostics as `previous.diagnostics` followed by this
 *   stage's entries, in a fresh array: upstream envelopes and their arrays
 *   are never mutated or frozen in place;
 * - inherits `source` from the predecessor envelope via the contracts
 *   factory, keeping the provenance chain stable;
 * - carries no removal algorithm and reads no downstream configuration
 *   (e.g. Markdown flavor). Story B keeps the existing removal code
 *   untouched; operations are injected by the orchestrator.
 *
 * Module constraints:
 * - Depends only on `src/core/pipeline/contracts.ts`; no other stage,
 *   extractor, exporter, or concrete DOM implementation is imported.
 * - No host globals (`window`, `document`); the root element is always the
 *   injected predecessor payload.
 */

import {
	createFilteredContent,
	type FilteredContent,
	type FilteredPayload,
	type RecoveredContent,
	type StageDiagnostic
} from '../../core/pipeline/contracts';

/**
 * Run the `filter` stage: hand the recovered root to `operation` and wrap
 * its filtered payload into a frozen `FilteredContent` envelope tagged with
 * `stage: 'filter'`, accumulated diagnostics, and the inherited source.
 */
export function runFilterStage<E>(
	previous: RecoveredContent<E>,
	operation: (root: E) => FilteredPayload<E>,
	diagnostics: readonly StageDiagnostic[] = []
): FilteredContent<E> {
	const payload = operation(previous.payload.root);
	return createFilteredContent(payload, previous, previous.diagnostics.concat(diagnostics));
}
