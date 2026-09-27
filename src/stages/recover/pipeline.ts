/**
 * RFC-6201 Story C — recover-stage full pipeline.
 *
 * This module owns the complete recover-step orchestration sequence: the
 * metadata-block family pass, external footnote adoption, the footnote/
 * callout/math/code/media recovery families, and the interleaved
 * normalize-stage footnote standardization pass. Contract invariants:
 * fixed profileStep order and keys, fixed `changes` order, fixed media
 * base URL policy and media resource bridge write-back, and null-root
 * pass-through semantics owned by the port.
 *
 * Module constraints:
 * - Depends only on sibling recover-stage modules, one normalize-stage
 *   module (`stages/normalize/footnotes.ts`, interleaved into the recover
 *   sequence by design), canonical stage input types, and the profile
   * resource type. No dependency on `src/application/*`, the extraction
   * session, or any compat ports module.
 * - No host globals; the working clone and content root are injected.
 */

import type { CanonicalStageInputMetadata } from '../canonical-input';
import { recoverMathFamily } from './math';
import { recoverCodeFamily } from './code';
import { mediaRecoverBaseUrl, recoverMediaFamily } from './media';
import { recoverCalloutFamily } from './callouts';
import { adoptExternalFootnotes, recoverFootnoteFamily } from './footnotes';
import { recoverMetadataBlockFamily } from './metadata-block';
import { standardizeFootnotes } from '../normalize/footnotes';
import type { ResourceInput } from '../../profile/resources';

/**
 * Minimal structural input the recover pipeline needs. This is a
 * purpose-built stage contract, not an alias of the application-layer
 * attempt input: only the fields the recover sequence actually consumes.
 */
export interface RecoverPipelineInput {
	/** Per-attempt working clone; recovery passes mutate it. */
	readonly clone: Document;
	/** Canonical stage metadata view (metadata-block removal gate). */
	readonly metadata: CanonicalStageInputMetadata;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Engine-internal media resources collected during recover. */
	readonly mediaResourceBridge: { inputs: readonly ResourceInput[] };
	/** Source document URL used to resolve recovered media URLs. */
	readonly sourceUrl: string | undefined;
}

/**
 * Run the full recover sequence over the located content element and return
 * the recovered payload (`root` plus the ordered `changes` list). A null
 * root passes through untouched with no changes — the port turns that into
 * the canonical null-root RecoveredContent envelope.
 */
export function runRecoverPipeline(
	contentElement: Element,
	input: RecoverPipelineInput
): { root: Element; changes: string[] } {
	const changes: string[] = [];

	// RFC-6201 Story C: the metadata-block family pass (h1-adjacent
	// byline removal gate + <wbr> stripping) is owned by the
	// recover-stage module `stages/recover/metadata-block.ts`; the
	// port only wires canonical stage input/output.
	input.profileStep('removeMetadataBlock', () => {
		if (recoverMetadataBlockFamily(contentElement, input.metadata).applied) {
			changes.push('metadata-block');
		}
	});

	// Pull in footnote sections that live outside the main content element
	input.profileStep('adoptExternalFootnotes', () => {
		if (adoptExternalFootnotes(contentElement, input.clone)) {
			changes.push('external-footnotes');
		}
	});

	// Footnote recovery family: an independent candidate pass of the
	// recover family, after external footnote sections are adopted and
	// before hidden-element removal. The handler only marks engine-internal
	// relations/diagnostics — it never moves definitions — so the
	// normalize-stage footnote pass below neither double-runs nor changes
	// existing output.
	input.profileStep('recoverFootnotes', () => {
		if (recoverFootnoteFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('footnotes-recover');
		}
	});

	// Normalize-stage footnote pass (module: stages/normalize/footnotes.ts):
	// standardize footnotes before cleanup (CSS sidenotes use display:none).
	// It runs here in the recover block because it must interleave with the
	// hidden-element removal order; module ownership belongs to the
	// normalize-stage boundary, and output is stable.
	input.profileStep('standardizeFootnotes', () => {
		if (standardizeFootnotes(contentElement) > 0) {
			changes.push('footnotes');
		}
	});

	// Callout recovery family: run through the unified `callout.recover`
	// handler before hidden-element removal and before class-based removals
	// strip `.alert`-style classes — that is when the source evidence
	// (visual class, title element, fold state) is still observable and
	// collapsed content has not been deleted by the hidden filter.
	input.profileStep('recoverCallouts', () => {
		if (recoverCalloutFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('callouts');
		}
	});

	// Math recovery family: run through the unified `math.recover` handler
	// before hidden-element removal so hidden semantic copies are read
	// while they still exist.
	input.profileStep('recoverMath', () => {
		if (recoverMathFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('math');
		}
	});

	// Code recovery family: run through the unified `code.recover` handler
	// before hidden-element removal and before class-based removals strip
	// highlighter classes — that is when the source evidence (language,
	// gutters, captions) is still observable.
	input.profileStep('recoverCode', () => {
		if (recoverCodeFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('code');
		}
	});

	// Media recovery family: run through the unified `media.recover` handler
	// before hidden-element removal and before the `noscript` tag is
	// stripped — that is when lazy attributes, `<picture>` sources and
	// `<noscript>` fallbacks are still observable.
	input.profileStep('recoverMedia', () => {
		// Resolve recovered URLs against the document `<base href>` when
		// present (same policy as `resolveRelativeUrls`), not against the
		// raw document URL — otherwise a lazy/noscript `x1.png` gets frozen
		// against the page URL instead of the base.
		const stats = recoverMediaFamily(
			contentElement,
			input.clone,
			mediaRecoverBaseUrl(input.clone, input.sourceUrl),
		);
		input.mediaResourceBridge.inputs = stats.resourceInputs;
		if (stats.processedCount > 0) {
			changes.push('media');
		}
	});

	return { root: contentElement, changes };
}
