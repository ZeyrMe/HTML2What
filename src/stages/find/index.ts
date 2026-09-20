/**
 * RFC-2201 Story B — `find` stage facade.
 *
 * Wraps one injected locate operation into the `find` envelope defined by
 * RFC-2201 Story A. The facade owns only envelope concerns:
 * - runs `operation` against the caller-provided working document as-is —
 *   the document is never cloned, copied, or re-parsed here, so the located
 *   `root` stays the working-document node the operation returned;
 * - copies the source reference and diagnostics into envelope-owned values,
 *   so caller objects are neither retained nor frozen in place;
 * - carries no location algorithm. Story B keeps the existing location code
 *   untouched; operations are injected by the orchestrator.
 *
 * Module constraints:
 * - Depends only on `src/core/pipeline/contracts.ts`; no other stage,
 *   extractor, exporter, or concrete DOM implementation is imported.
 * - No host globals (`window`, `document`); the working document is always
 *   the injected parameter.
 */

import {
	createLocatedContent,
	type LocatedContent,
	type LocatedPayload,
	type StageDiagnostic,
	type StageSourceReference
} from '../../core/pipeline/contracts';

/**
 * Run the `find` stage: hand the working document to `operation` and wrap
 * its located payload into a frozen `LocatedContent` envelope tagged with
 * `stage: 'find'` and the passed source reference. The returned envelope is
 * the provenance root for every downstream stage.
 */
export function runFindStage<E>(
	document: Document,
	source: StageSourceReference,
	operation: (document: Document) => LocatedPayload<E>,
	diagnostics: readonly StageDiagnostic[] = []
): LocatedContent<E> {
	const payload = operation(document);
	const envelopeSource: StageSourceReference = { id: source.id, kind: source.kind };
	return createLocatedContent(payload, envelopeSource, [...diagnostics]);
}
