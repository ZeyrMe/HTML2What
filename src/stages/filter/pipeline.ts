/**
 * RFC-6201 Story C — filter-stage full pipeline (ported from ports.ts).
 *
 * This module owns the complete filter-step removal sequence that used to
 * live inline in the `filter` port (historically in the deleted ports module): small-image
 * removal, hidden-element removal, "eyebrow" label removal, selector-based
 * clutter removal, low-scoring block removal, and content-pattern removal.
 * The bodies are moved verbatim — same order, same profileStep keys, same
 * options gates, same arguments/URL/metadata values, same removal-sink
 * accounting (including the `removalsBefore`/`removedCount` delta).
 *
 * Module constraints:
 * - Depends only on sibling filter-stage modules, canonical stage input
 *   types, and the removal diagnostics sink type. No dependency on
 *   `src/application/*`, the extraction session, the deleted compat
 * ports module,
 *   the pipeline adapter module, or any public facade.
 * - No host globals; the working clone, content root, and a narrow
 *   structural host view are injected.
 */

import type {
	CanonicalStageInputMetadata,
	CanonicalStageOptions
} from '../canonical-input';
import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';
import { removeRuleElements } from './rule-selectors';
import { removeSmallImages } from './small-images';
import { removeHiddenElements } from './hidden';
import { removeBySelector } from './selectors';
import { removeByContentPattern, removeEyebrowLabel } from './content-patterns';
import { scoreAndRemove } from './scoring';

/**
 * Minimal structural host view the filter sequence needs. `url` is the
 * effective URL the port resolved from its host (`options.url || doc.URL`)
 * — the pipeline never touches the live document itself.
 */
export interface FilterPipelineHost {
	/** Whether debug logging is enabled on the host. */
	readonly debug: boolean;
	/** Effective document URL used by content-pattern removal. */
	readonly url: string;
}

/**
 * Minimal structural input the filter pipeline needs. This is a
 * purpose-built stage contract, not an alias of the application-layer
 * attempt input: only the fields the removal sequence actually consumes.
 */
export interface FilterPipelineInput {
	/** Per-attempt working clone; the removal passes mutate it. */
	readonly clone: Document;
	/** Options gates consumed by the removal passes. */
	readonly options: Pick<
		CanonicalStageOptions,
		| 'domRules'
		| 'removeSmallImages'
		| 'removeHiddenElements'
		| 'removeContentPatterns'
		| 'removeExactSelectors'
		| 'removePartialSelectors'
		| 'removeLowScoring'
	>;
	/** Canonical stage metadata view (title/description for patterns). */
	readonly metadata: Pick<CanonicalStageInputMetadata, 'title' | 'description'>;
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
	/** Removal diagnostics sink shared by the removal passes. */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Narrow structural host view (debug flag, effective URL). */
	readonly host: FilterPipelineHost;
}

/**
 * Run the full filter removal sequence over the recovered content element
 * and return the filtered payload (`root` plus the number of removals
 * recorded by the sink during this run). A null root is not handled here —
 * the port owns the null-root passthrough envelope.
 */
export function runFilterPipeline(
	contentElement: Element,
	input: FilterPipelineInput
): { root: Element; removedCount: number } {
	const removalsBefore = input.removalSink.size();
	if (input.options.domRules) {
		input.profileStep('removeRuleElements', () => removeRuleElements(
			input.clone, contentElement, input.options.domRules?.remove ?? [], input.removalSink,
		));
	}

	// Remove small images
	input.profileStep('removeSmallImages', () => {
		if (input.options.removeSmallImages) {
			removeSmallImages(input.clone, input.smallImages, input.host.debug);
		}
	});

	// Remove hidden elements using computed styles
	input.profileStep('removeHiddenElements', () => {
		if (input.options.removeHiddenElements) {
			removeHiddenElements(input.clone, input.host.debug, input.removalSink);
		}
	});

	// Remove "eyebrow" category labels before selector removal — these
	// are anchored on the first <h1>, which some sites strip via class
	// (e.g. Substack's .post-title) in the selector phase.
	input.profileStep('removeEyebrowLabel', () => {
		if (input.options.removeContentPatterns) {
			removeEyebrowLabel(contentElement, input.removalSink);
		}
	});

	// Remove clutter using selectors — deterministic removal of known
	// non-content elements (nav, footer, .sidebar, etc.) by class/id.
	// Runs before scoring so the heuristic scorer sees a cleaner DOM.
	input.profileStep('removeBySelector', () => {
		if (input.options.removeExactSelectors || input.options.removePartialSelectors) {
			removeBySelector(
				input.clone,
				input.host.debug,
				input.options.removeExactSelectors,
				input.options.removePartialSelectors,
				contentElement,
				input.removalSink,
				input.options.removeHiddenElements === false
			);
		}
	});

	// Remove non-content blocks by scoring — heuristic removal based
	// on link density, text ratios, and navigation indicators.
	input.profileStep('removeLowScoring', () => {
		if (input.options.removeLowScoring) {
			scoreAndRemove(input.clone, input.host.debug, input.removalSink, contentElement);
		}
	});

	// Remove elements by content patterns (read time, boilerplate, article cards)
	input.profileStep('removeByContentPattern', () => {
		if (input.options.removeContentPatterns) {
			const url = input.host.url || '';
			removeByContentPattern(contentElement, url, input.metadata.title || '', input.metadata.description || '', input.removalSink);
		}
	});

	return { root: contentElement, removedCount: input.removalSink.size() - removalsBefore };
}
