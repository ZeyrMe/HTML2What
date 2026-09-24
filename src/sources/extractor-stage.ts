/**
 * RFC-2201 Story C — legacy extractor source adapter.
 *
 * Legacy site extractors hand the engine two mutually exclusive content
 * sources: a `contentSelector` that re-enters the shared cleanup pipeline,
 * or a `contentHtml` string that bypasses it. This adapter turns that
 * implicit either/or into an explicit, frozen stage input discriminated by
 * a `kind` field, so callers dispatch on a value instead of re-deriving the
 * historical rules at each call site.
 *
 * Historical semantics preserved verbatim:
 * - `contentSelector` wins whenever it is set, even when `contentHtml` also
 *   carries content;
 * - a selector that matches nothing is a *recoverable* miss — content
 *   location falls back to automatic detection while extractor metadata
 *   still applies;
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

import type { StageDiagnostic } from '../core/pipeline/contracts';
import type { SourceExtractorOutput } from './contracts';

/**
 * Frozen stage input produced from a legacy extractor result.
 *
 * The `kind` field is the sole dispatch discriminant:
 * - `selector`  — the extractor's selector matched; the document subtree it
 *   identifies must flow through the shared cleanup pipeline;
 * - `fallback`  — the extractor's selector matched nothing; automatic
 *   content location must recover, still with the extractor's selector as
 *   provenance and its metadata merged into the result;
 * - `html`      — no selector was provided; the extractor's HTML is the
 *   content source and takes the direct extractor response path.
 */
export type ExtractorStageInput =
	| {
			readonly kind: 'selector';
			readonly contentSelector: string;
			readonly diagnostics: readonly StageDiagnostic[];
	  }
	| {
			readonly kind: 'fallback';
			readonly contentSelector: string;
			readonly diagnostics: readonly StageDiagnostic[];
	  }
	| {
			readonly kind: 'html';
			readonly contentHtml: string;
			readonly diagnostics: readonly StageDiagnostic[];
	  };

function freezeDiagnostic(code: string, message: string, recoverable?: boolean): StageDiagnostic {
	return Object.freeze(
		recoverable === undefined ? { code, message } : { code, message, recoverable }
	);
}

/**
 * Adapt a legacy extractor result into a frozen stage input.
 *
 * The adapter only classifies the source; it never parses, clones, or
 * mutates anything, and never reads extractor variables — metadata merging
 * stays with the caller so the stage input stays a pure content-source
 * decision. Both the returned input and its `diagnostics` array are frozen,
 * as are the diagnostic objects themselves. The input is the DOM-free
 * structural `SourceExtractorOutput` contract, so callers pass any
 * legacy-shaped result structurally.
 */
export function adaptExtractorSource(
	document: Document,
	extracted: SourceExtractorOutput
): ExtractorStageInput {
	const contentSelector = extracted.contentSelector;

	if (contentSelector) {
		const selectorDiagnostic = freezeDiagnostic(
			'legacy-extractor-selector',
			`Extractor contentSelector '${contentSelector}' takes priority over contentHtml`
		);
		const matched = document.querySelector(contentSelector) !== null;

		if (matched) {
			return Object.freeze({
				kind: 'selector',
				contentSelector,
				diagnostics: Object.freeze([selectorDiagnostic])
			});
		}

		const missDiagnostic = freezeDiagnostic(
			'legacy-extractor-selector-miss',
			`Extractor contentSelector '${contentSelector}' matched nothing; recovering via automatic content location`,
			true
		);
		return Object.freeze({
			kind: 'fallback',
			contentSelector,
			diagnostics: Object.freeze([selectorDiagnostic, missDiagnostic])
		});
	}

	return Object.freeze({
		kind: 'html',
		contentHtml: extracted.contentHtml,
		diagnostics: Object.freeze([
			freezeDiagnostic(
				'legacy-extractor-html',
				'Extractor contentHtml is used directly; no contentSelector was provided'
			)
		])
	});
}
