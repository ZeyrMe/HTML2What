/**
 * RFC-6201 Story C — recover-stage full pipeline (ported from ports.ts).
 *
 * This module owns the complete recover-step orchestration sequence that
 * used to live inline in the `recover` port (src/stages/ports.ts): the
 * metadata-block family pass, external footnote adoption, the footnote/
 * callout/math/code/media recovery families, and the interleaved
 * normalize-stage footnote standardization pass. The bodies are moved
 * verbatim — same order, same profileStep keys, same `changes` order, same
 * media base URL policy, same media resource bridge write-back, same
 * null-root pass-through semantics.
 *
 * Module constraints:
 * - Depends only on sibling recover-stage modules, one normalize-stage
 *   module (`stages/normalize/footnotes.ts`, historically interleaved into
   * the recover sequence), canonical stage input types, and the profile
   * resource type. No dependency on `src/application/*`, the extraction
   * session, or `src/stages/ports.ts`.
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

	// RFC-4405 Story C: run the Story B `footnote.recover` handler as an
	// independent candidate pass of the recover family, after external
	// footnote sections are adopted and before hidden-element removal.
	// The handler only marks engine-internal relations/diagnostics — it
	// never moves definitions — so the normalize-stage footnote pass below
	// neither double-runs nor changes existing output.
	input.profileStep('recoverFootnotes', () => {
		if (recoverFootnoteFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('footnotes-recover');
		}
	});

	// Normalize-stage footnote pass (module: stages/normalize/footnotes.ts):
	// standardize footnotes before cleanup (CSS sidenotes use display:none).
	// It still runs here in the recover block because it must interleave
	// with the hidden-element removal order; only the module ownership moved
	// to the normalize-stage boundary — output is unchanged.
	input.profileStep('standardizeFootnotes', () => {
		if (standardizeFootnotes(contentElement) > 0) {
			changes.push('footnotes');
		}
	});

	// RFC-4405 Story C: recover the callout family through the unified
	// `callout.recover` handler before hidden-element removal and before
	// class-based removals strip `.alert`-style classes — that is when
	// the source evidence (visual class, title element, fold state) is
	// still observable and collapsed content has not been deleted by the
	// hidden filter. This replaces the legacy callout pass.
	input.profileStep('recoverCallouts', () => {
		if (recoverCalloutFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('callouts');
		}
	});

	// RFC-4402 Story C: recover the math family through the unified
	// `math.recover` handler before hidden-element removal so hidden
	// semantic copies are read while they still exist. This replaces the
	// legacy math branches that used to run in the element-standardization dispatch (`normalizeElements`).
	input.profileStep('recoverMath', () => {
		if (recoverMathFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('math');
		}
	});

	// RFC-4403 Story C: recover the code family through the unified
	// `code.recover` handler before hidden-element removal and before
	// class-based removals strip highlighter classes — that is when the
	// Story A evidence (language, gutters, captions) is still observable.
	// This replaces the legacy code branches that used to run in
	// the element-standardization dispatch `normalizeElements` (codeBlockRules, wrapPreformattedCode, the
	// code > pre nesting fix and mergeAdjacentVersoCodeBlocks).
	input.profileStep('recoverCode', () => {
		if (recoverCodeFamily(contentElement, input.clone).processedCount > 0) {
			changes.push('code');
		}
	});

	// RFC-4404 Story C: recover the media family through the unified
	// `media.recover` handler before hidden-element removal and before
	// the `noscript` tag is stripped — that is when lazy attributes,
	// `<picture>` sources and `<noscript>` fallbacks are still
	// observable. This replaces the legacy body-level
	// `_resolveNoscriptImages` pass that used to run in parse().
	input.profileStep('recoverMedia', () => {
		// RFC-4404 Story C regression fix: resolve recovered URLs against
		// the document `<base href>` when present (same policy as
		// `resolveRelativeUrls`), not against the raw document URL —
		// otherwise a lazy/noscript `x1.png` gets frozen against the
		// page URL instead of the base.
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
