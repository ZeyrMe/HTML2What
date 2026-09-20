/**
 * RFC-2201 Story B — `recover` stage facade.
 *
 * Wraps one injected recovery operation (footnotes, callouts, metadata
 * blocks, …) into the `recover` envelope defined by RFC-2201 Story A.
 * The facade owns only envelope concerns:
 * - runs `operation` with the located root (`previous.payload.root`) as-is —
 *   the working document is never cloned or copied here, and the returned
 *   `root` stays the node the operation hands back;
 * - accumulates diagnostics as `previous.diagnostics` followed by this
 *   stage's entries, in a fresh array: upstream envelopes and their arrays
 *   are never mutated or frozen in place;
 * - inherits `source` from the predecessor envelope via the contracts
 *   factory, keeping the provenance chain stable;
 * - carries no recovery algorithm. Story B keeps the existing recovery code
 *   untouched; operations are injected by the orchestrator.
 *
 * Module constraints:
 * - Depends only on `src/core/pipeline/contracts.ts`; no other stage,
 *   extractor, exporter, or concrete DOM implementation is imported.
 * - No host globals (`window`, `document`); the root element is always the
 *   injected predecessor payload.
 */

import {
	createRecoveredContent,
	type LocatedContent,
	type RecoveredContent,
	type RecoveredPayload,
	type StageDiagnostic
} from '../../core/pipeline/contracts';

/**
 * Run the `recover` stage: hand the located root to `operation` and wrap its
 * recovered payload into a frozen `RecoveredContent` envelope tagged with
 * `stage: 'recover'`, accumulated diagnostics, and the inherited source.
 */
export function runRecoverStage<E>(
	previous: LocatedContent<E>,
	operation: (root: E) => RecoveredPayload<E>,
	diagnostics: readonly StageDiagnostic[] = []
): RecoveredContent<E> {
	const payload = operation(previous.payload.root);
	return createRecoveredContent(payload, previous, previous.diagnostics.concat(diagnostics));
}
