/**
 * RFC-6201 Story C — normalize-stage full pipeline (ported from ports.ts).
 *
 * This module owns the complete normalize-step orchestration sequence that
 * used to live inline in the `normalize` port (historically in the deleted ports module): content
 * standardization (`normalizeContent`, below), relative-URL resolution,
 * media image deduplication, and cover/hero image removal with the
 * cover-image upgrade commit back onto the bridge. The bodies are moved
 * verbatim — same order, same profileStep keys (`normalizeContent`,
 * `resolveRelativeUrls`), same sourceDoc-vs-doc split, same effective URL,
 * same media resource bridge read, same cover-image commit semantics.
 *
 * RFC-6201 batch: the legacy `pipeline.ts` module that previously held
 * `normalizeContent` was dissolved; its step sequence, profiling wrapper,
 * debug/non-debug branches, and step names moved into this module verbatim
 * (same steps, same order, same debug/profile semantics, same output). No
 * compatibility alias, re-export, or second implementation remains.
 *
 * Module constraints:
 * - Depends only on normalize-stage sibling modules, canonical stage input
 *   types, and the profile resource type. No dependency on
 *   `src/application/*`, the extraction session, the deleted compat
 * ports module,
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
import { resolveRelativeUrls } from './urls';
import { removePermalinkAnchors, removeTrailingHeadings, standardizeHeadingTitles } from './headings';
import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './cleanup';
import { removeEmptyLines, normalizeSpaces } from './whitespace';
import { replaceCustomElements } from './custom-elements';
import { unwrapLayoutTables, standardizeTables } from './tables';
import { convertDataAsSpans, convertBlockSpans, unwrapBareSpans, standardizeDropCaps } from './spans';
import { stripUnwantedAttributes } from './attributes';
import { resolveSvgColors } from './svg';
import { flattenWrapperElements } from './flatten';
import { removeObsoleteElements } from './obsolete-elements';
import { unwrapSpecialLinks } from './links';
import { logDebug } from '../../utils';
import { normalizeElements } from './elements';

export function normalizeContent(element: Element, metadata: { readonly title: string }, doc: Document, debug: boolean = false, subProfile?: Record<string, number>): void {
	const step = subProfile
		? <T>(name: string, fn: () => T): T => {
			const t = performance.now();
			const r = fn();
			subProfile[name] = (subProfile[name] ?? 0) + Math.round(performance.now() - t);
			return r;
		}
		: <T>(_: string, fn: () => T): T => fn();

	step('standardizeDropCaps', () => standardizeDropCaps(element, debug));
	step('normalizeSpaces', () => normalizeSpaces(element));
	step('removeHtmlComments', () => removeHtmlComments(element, debug));
	step('standardizeHeadings', () => standardizeHeadingTitles(element, metadata.title, doc));
	step('normalizeElements', () => normalizeElements(element, doc, debug, subProfile));
	// RFC-6201 batch: the legacy table branches (empty-table removal,
	// single-column layout-table unwrap) moved out of the
	// element-standardization dispatch (`normalizeElements`) into the table boundary; they still run
	// at the same relative point — after the element rules and before
	// resolveSvgColors. The later `unwrapLayoutTables` step below is a
	// distinct, later unwrap and is preserved unchanged.
	step('standardizeTables', () => standardizeTables(element, doc, debug));
	step('resolveSvgColors', () => resolveSvgColors(element, doc));

	if (!debug) {
		step('replaceCustomElements', () => replaceCustomElements(element, doc, debug));
		step('convertDataAsSpans', () => convertDataAsSpans(element, doc, debug));
		step('convertBlockSpans', () => convertBlockSpans(element, doc, debug));
		step('unwrapLayoutTables', () => unwrapLayoutTables(element, debug));
		step('flattenWrapperElements[1]', () => flattenWrapperElements(element, doc, debug));
		step('removePermalinkAnchors', () => removePermalinkAnchors(element));
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('unwrapBareSpans', () => unwrapBareSpans(element, debug));

		step('unwrapSpecialLinks', () => unwrapSpecialLinks(element, doc));

		step('removeObsoleteElements', () => removeObsoleteElements(element));
		step('removeEmptyElements', () => removeEmptyElements(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('removeOrphanedDividers[1]', () => removeOrphanedDividers(element));
		step('flattenWrapperElements[2]', () => flattenWrapperElements(element, doc, debug));
		step('removeOrphanedDividers[2]', () => removeOrphanedDividers(element));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		step('removeEmptyLines', () => removeEmptyLines(element, doc, debug));
	} else {
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		logDebug(debug, 'Debug mode: Skipping div flattening to preserve structure');
	}
}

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
