/**
 * RFC-6201 Story C: application-level attempt option adaptation.
 *
 * Historical semantics frozen from the legacy recursive-call wrapper: when a
 * site extractor supplies a content selector, the retry that consumes it
 * rebuilds its options from the session base (dropping all transient retry
 * overrides), keeps exactly the extractor's selector, and disables scoring
 * and hidden-element removal so the extractor-owned root is not filtered.
 *
 * Pure and DOM-free; the session calls this instead of owning the adaptation.
 */

import type { ExtractionOptions } from '../types';

/**
 * Build the attempt options for an extractor-owned selector stage.
 *
 * @param base session base options (already merged with pipeline defaults)
 * @param contentSelector extractor-resolved content selector
 */
export function buildExtractorSelectorAttemptOptions(
	base: ExtractionOptions,
	contentSelector: string,
): ExtractionOptions {
	return {
		...base,
		contentSelector,
		removeLowScoring: false,
		removeHiddenElements: false,
	};
}
