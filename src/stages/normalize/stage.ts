/**
 * RFC-6201 Story C — normalize-stage full pipeline (ported from ports.ts).
 *
 * This module owns the complete normalize-step orchestration sequence that
 * used to live inline in the `normalize` port (src/stages/ports.ts): content
 * standardization (the legacy algorithm body remains in the sibling
 * `pipeline.ts` — `normalizeContent`), relative-URL resolution, media image
 * deduplication, and cover/hero image removal with the cover-image upgrade
 * commit back onto the bridge. The bodies are moved verbatim — same order,
 * same profileStep keys (`normalizeContent`, `resolveRelativeUrls`), same
 * sourceDoc-vs-doc split, same effective URL, same media resource bridge
 * read, same cover-image commit semantics.
 *
 * Naming note: this is the stage-owned port wiring. The sibling
 * `pipeline.ts` keeps the legacy normalize algorithm orchestration
 * (`normalizeContent` / `normalizeExtractorOutput`) and is not to be
 * confused with this module's step sequence.
 *
 * Module constraints:
 * - Depends only on normalize-stage sibling modules, canonical stage input
 *   types, and the profile resource type. No dependency on
 *   `src/application/*`, the extraction session, `src/stages/ports.ts`,
 *   the pipeline adapter module, or any public facade.
 * - No host globals; the working document, source document, and content
 *   root are injected.
 */

import type {
	CanonicalStageInputMetadata,
	CoverImageUpgradeBridge
} from '../canonical-input';
import type { ResourceInput } from '../../profile/resources';
import { deduplicateMediaImages, removeCoverImage } from './media-resources';
import { normalizeContent } from './pipeline';
import { resolveRelativeUrls } from './urls';

/**
 * Minimal structural host view the normalize sequence needs. `effectiveUrl`
 * is the URL the port resolved from its host (`options.url || doc.URL`);
 * `sourceUrl` is the context source URL the dedup policy historically used
 * as its base — the two are distinct historical values and stay distinct.
 * The sequence never touches the application host itself.
 */
export interface NormalizeStageHost {
	/** Live caller document — normalizeContent reads the live window (SVG CSS var measurement). */
	readonly sourceDoc: Document;
	/** Working document — resolveRelativeUrls looks up `<base href>` here. */
	readonly doc: Document;
	/** Whether debug logging is enabled on the host. */
	readonly debug: boolean;
	/** Effective document URL used for relative URL resolution (`options.url || doc.URL`). */
	readonly effectiveUrl: string | undefined;
	/** Context source URL used as the media dedup base. */
	readonly sourceUrl: string | undefined;
}

/**
 * Minimal structural input the normalize pipeline needs. This is a
 * purpose-built stage contract, not an alias of the application-layer
 * attempt input: only the fields the normalize sequence actually consumes.
 */
export interface NormalizePipelineInput {
	/** Canonical stage metadata view (title for heading normalization). */
	readonly metadata: Pick<CanonicalStageInputMetadata, 'title'>;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Sub-profile accumulator when profiling is enabled; undefined otherwise. */
	readonly subProfile: Record<string, number> | undefined;
	/** Engine-internal media resources collected during recover. */
	readonly mediaResourceBridge: { inputs: readonly ResourceInput[] };
	/** Cover image URL holder; the normalize stage records upgrades here. */
	readonly coverImage: CoverImageUpgradeBridge;
	/** Narrow structural host view (documents, debug, URLs). */
	readonly host: NormalizeStageHost;
}

/**
 * Run the full normalize sequence over the located content element and
 * return the normalized payload (`root` plus an intentionally empty `html`
 * — export must sanitize the tree before serializing). A null root is not
 * handled here — the port owns the null-root passthrough envelope.
 */
export function runNormalizePipeline(
	contentElement: Element,
	input: NormalizePipelineInput
): { root: Element; html: '' } {
	// Normalize the main content. The sourceDoc argument preserves its
	// historical value — the caller's live document — because
	// resolveSvgColors measures CSS var() colors through the live window,
	// which working clones lack. Element factories accept either document.
	input.profileStep('normalizeContent', () => {
		normalizeContent(
			contentElement,
			input.metadata,
			input.host.sourceDoc,
			input.host.debug,
			input.subProfile
		);
	});

	// Resolve relative URLs to absolute
	input.profileStep('resolveRelativeUrls', () =>
		resolveRelativeUrls(contentElement, input.host.doc, input.host.effectiveUrl));

	// Remove duplicate images (same alt, different resolution)
	// after all image processing and URL resolution is complete.
	// RFC-4404 Story C: the dedup policy now lives in the
	// normalize-stage resource layer and folds the recover-stage
	// resource bridge into the frozen RFC-3102 resource registry.
	deduplicateMediaImages(contentElement, input.mediaResourceBridge.inputs, input.host.sourceUrl);
	// Remove cover/hero image that duplicates the metadata image.
	// RFC-6201: the cover-removal policy now lives in the
	// normalize-stage media-resources module.
	const bestCoverUrl = removeCoverImage(contentElement, input.coverImage.current);
	if (bestCoverUrl) {
		input.coverImage.current = bestCoverUrl;
	}

	// The final HTML is intentionally not serialized here: export must
	// sanitize the tree first (neutralizing an unsafe root strips its
	// id/class), so this field stays empty until export runs.
	return { root: contentElement, html: '' };
}
