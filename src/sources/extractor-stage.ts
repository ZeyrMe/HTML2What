/**
 * RFC-6201 — source-contract extractor stage classification.
 *
 * A site extractor hands the engine two mutually exclusive content sources:
 * a `contentSelector` that re-enters the shared cleanup pipeline, or a
 * `contentHtml` string that takes the direct extractor response path. This
 * module turns that implicit either/or into an explicit, frozen stage input
 * discriminated by a single `kind` field. The historical three-way
 * classification (selector / selector-miss fallback / html) was collapsed
 * in RFC-6201: a selector miss is not a distinct stage — the pipeline that
 * owns the document resolves the selector and falls back to automatic
 * content location on a miss — so only a `matched` flag survives.
 *
 * Semantics preserved verbatim:
 * - `contentSelector` wins whenever it is set, even when `contentHtml` also
 *   carries content;
 * - a selector that matches nothing is a *recoverable* miss — recorded in
 *   `matched: false` — content location falls back to automatic detection
 *   while extractor metadata still applies;
 * - with no selector, `contentHtml` is passed through as-is — including the
 *   empty string, which downstream code treats as "no content".
 *
 * Module constraints:
 * - Uses only the standard DOM `Document` interface; no concrete DOM
 *   implementation is imported and no host globals are read.
 * - A structurally invalid selector propagates the underlying
 *   `querySelector` exception to the caller, matching the historical
 *   behavior where the surrounding pipeline try/catch handled it.
 */

import type { SourceExtractorOutput } from './contracts';

/**
 * Frozen stage input produced from an extractor result.
 *
 * The `kind` field is the sole dispatch discriminant:
 * - `selector` — the extractor supplied a selector; the content subtree it
 *   identifies (or, on a miss, automatic content location) must flow
 *   through the shared cleanup pipeline, with the extractor's metadata
 *   merged into the result;
 * - `html` — no selector was provided; the extractor's HTML is the content
 *   source and takes the direct extractor response path.
 */
export type ExtractorStageInput =
	| {
			readonly kind: 'selector';
			readonly contentSelector: string;
			/** Whether the selector matched the working document. */
			readonly matched: boolean;
	  }
	| {
			readonly kind: 'html';
			readonly contentHtml: string;
	  };

/**
 * Adapt an extractor result into a frozen stage input.
 *
 * The adapter only classifies the source; it never parses, clones, or
 * mutates anything, and never reads extractor variables — metadata merging
 * stays with the caller so the stage input stays a pure content-source
 * decision. The input is the DOM-free structural `SourceExtractorOutput`
 * contract, so callers pass any extractor-shaped result structurally.
 */
export function adaptExtractorSource(
	document: Document,
	extracted: SourceExtractorOutput
): ExtractorStageInput {
	const contentSelector = extracted.contentSelector;

	if (contentSelector) {
		return Object.freeze({
			kind: 'selector' as const,
			contentSelector,
			matched: document.querySelector(contentSelector) !== null
		});
	}

	return Object.freeze({
		kind: 'html' as const,
		contentHtml: extracted.contentHtml
	});
}
