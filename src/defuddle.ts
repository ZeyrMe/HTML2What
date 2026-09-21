import { MetadataExtractor } from './metadata';
import { DefuddleMetadata, DefuddleOptions, DefuddleResponse, MetaTagItem } from './types';
import { ExtractorRegistry } from './extractor-registry';
import type { ExtractorOptions } from './extractors/_base';
import { BaseExtractor } from './extractors/_base';
import { adaptLegacyExtractorSource } from './extractors/legacy-source-adapter';
import {
	MOBILE_WIDTH,
	BLOCK_ELEMENTS_SELECTOR,
	HIDDEN_EXACT_SKIP_SELECTOR,
	ENTRY_POINT_ELEMENTS
} from './constants';
import { standardizeContent, standardizeExtractorOutput } from './standardize';
import { standardizeFootnotes, FOOTNOTE_SECTION_RE } from './elements/footnotes';
import { standardizeCallouts } from './elements/callouts';
import { recoverMathFamily } from './stages/recover/math';
import { recoverCodeFamily } from './stages/recover/code';
import { ContentScorer, ContentScore } from './removals/scoring';
import { findSmallImages, removeSmallImages } from './removals/small-images';
import { removeHiddenElements } from './removals/hidden';
import { removeBySelector } from './removals/selectors';
import { removeByContentPattern, removeEyebrowLabel } from './removals/content-patterns';
import { removeMetadataBlock } from './removals/metadata-block';
import { getComputedStyle, countWords } from './utils';
import { parseHTML, serializeHTML, decodeHTMLEntities, isDangerousUrl, getClassName } from './utils/dom';
import { isRecord } from './utils/unknown';
import { createRemovalDiagnosticsSink, type RemovalDiagnosticsSink } from './diagnostics/removal-sink';
import { aggregateRemovalSnapshot, createDiagnosticAggregator } from './diagnostics/aggregate';
import { createProcessingContext, type ProcessingContext } from './core/input/create-context';
import type { InputError, InputErrorCode } from './core/input/contracts';
import {
	createExportedOutput,
	createFilteredContent,
	createLocatedContent,
	createNormalizedContent,
	createRecoveredContent,
	type ExportedOutput,
	type FilteredContent,
	type LocatedContent,
	type NormalizedContent,
	type RecoveredContent,
	type StageSourceReference
} from './core/pipeline/contracts';
import {
	runOrchestrator,
	type OrchestratorPorts,
	type StagePort
} from './core/pipeline/orchestrator';
import { prepareDocument } from './core/input/prepare/runner';
import { createShadowDomPass } from './core/input/prepare/shadow-dom';
import { createStreamingSsrPass } from './core/input/prepare/streaming-ssr';
import { cloneDocument } from './dom/clone-document';
import type { CloneError, CloneErrorCode } from './dom/contracts';

interface StyleChange {
	selector: string;
	styles: string;
}

/** Keys from extractor variables that map to top-level DefuddleResponse fields */
const STANDARD_VARIABLE_KEYS = new Set(['title', 'author', 'published', 'site', 'description', 'image', 'language']);

/**
 * Extractor metadata pending merge into a result produced on the
 * selector/fallback stage path (RFC-2201 Story C). Captured when the legacy
 * source adapter classifies an extractor's output, and applied to whatever
 * this pipeline invocation returns — mirroring the merge the historical
 * recursive parseInternal wrapper applied to its inner result.
 */
interface ExtractorStageMerge {
	readonly variables: { [key: string]: string } | undefined;
	readonly extractorType: string;
}

/**
 * Content element threaded through the legacy five-step pipeline (RFC-2202
 * Story B compat adapter). `null` when find locates no main content; the
 * recover/filter/normalize ports then pass through without mutating anything
 * and export produces the sanitized-body fallback result.
 */
type LegacyContentElement = Element | null;

/**
 * RFC-2202 Story B compat-adapter input: a snapshot of everything the five
 * legacy parseInternal steps need, captured once per invocation after the
 * extractor routing has settled. Accumulators (`removalSink`, `profile`)
 * are the same objects the inline steps wrote to, so timings and debug
 * records keep their legacy shape (RFC-2203 Story C: removal records now
 * arrive as deduplicated diagnostics events projected back onto
 * `DebugInfo.removals`); nothing here is replaced while the orchestrator runs.
 */
interface LegacyPipelineInput {
	/** Per-attempt working clone; the removal steps mutate it. */
	readonly clone: Document;
	/** Merged options: defaults + caller options + retry/extractor overrides. */
	readonly options: DefuddleOptions;
	/** Page metadata; mutated in place when a cover image upgrades `image`. */
	readonly metadata: DefuddleMetadata;
	/** Cached schema.org data (extracted before scripts are stripped). */
	readonly schemaOrgData: unknown;
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
	/** Removal diagnostics sink shared by the removal steps (RFC-2203 Story C). */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Profile accumulator returned on the success path when profiling is on. */
	readonly profile: Record<string, number>;
	/** Whether profiling is enabled (`this.options.profile ?? false`). */
	readonly doProfile: boolean;
	/** parseInternal start time, used for `parseTime`. */
	readonly startTime: number;
	/** Cached page meta tags attached to the result. */
	readonly pageMetaTags: MetaTagItem[];
	/** Extractor metadata merge armed on the selector/fallback path, if any. */
	readonly extractorStage: ExtractorStageMerge | undefined;
}

// CSS-special characters that make class names invalid in selectors (Tailwind utilities like sm:pt-[131px])
const UNSAFE_CSS_CLASS_RE = /[:\[\]()#>~+,]/;

// Mirrors the descendant removal list for unsafe-root checks.
const UNSAFE_ELEMENT_TAGS = new Set([
	'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'BASE',
	'ANIMATE', 'SET', 'ANIMATEMOTION', 'ANIMATETRANSFORM', 'ANIMATECOLOR', 'DISCARD'
]);

/** Pipeline defaults merged once at the context-creating entry (RFC-2101 Story C). */
const DEFAULT_PARSE_OPTIONS: DefuddleOptions = {
	removeExactSelectors: true,
	removePartialSelectors: true,
	removeHiddenElements: true,
	removeLowScoring: true,
	removeSmallImages: true,
	removeContentPatterns: true,
	standardize: true,
	includeReplies: 'extractors'
};

/**
 * Structured invalid-input error surfaced by the legacy entry points when the
 * processing context cannot be created (RFC-2101 Story C bridge).
 */
export class DefuddleInputError extends Error {
	readonly code: InputErrorCode;

	constructor(error: InputError) {
		super(`[defuddle] ${error.code}: ${error.message}`);
		this.name = 'DefuddleInputError';
		this.code = error.code;
	}
}

/**
 * Structured clone error thrown when the engine-owned working document cannot
 * be created (RFC-2102 Story B). Callers must treat the input document as
 * untouched — a failed clone never falls back to mutating the source.
 */
export class DefuddleCloneError extends Error {
	readonly code: CloneErrorCode;

	constructor(error: CloneError) {
		super(`[defuddle] clone-${error.code}: ${error.message}`);
		this.name = 'DefuddleCloneError';
		this.code = error.code;
	}
}

/** Legacy callers may pass an empty URL meaning "unspecified"; the context treats it as absent. */
function normalizeExplicitUrl(url: string | undefined): string | undefined {
	return typeof url === 'string' && url !== '' ? url : undefined;
}

export class Defuddle {
	// this.doc is the engine-owned working document (RFC-2102 Story B):
	// parse() replaces the caller's document with a clone before the first
	// mutation, and is briefly reassigned to a sanitized clone during the
	// schema.org fallback so re-extraction runs against stripped content.
	private doc: Document;
	// Caller-owned, read-only input document. Kept for reads that need the
	// live document's window (styleSheets, computed layout, shadow roots);
	// nothing may ever write to it.
	private readonly sourceDoc: Document;
	private options: DefuddleOptions;
	private readonly context: ProcessingContext;
	private debug: boolean;
	private _schemaOrgData: unknown;
	private _schemaOrgExtracted = false;
	private _metaTags: MetaTagItem[] | undefined;
	private _metadata: DefuddleMetadata | undefined;
	private _mobileStyles: StyleChange[] | undefined;
	private _smallImages: Set<string> | undefined;
	// RFC-2102 Story C: duration (ms) of the entry ownership clone performed
	// in parse() (source → working document). Folded into the `cloneDocument`
	// profile entry in parseInternal so the reported clone time covers the
	// total cloning cost of a parse. Re-measured on every parse() call.
	private _entryCloneMs = 0;

	/**
	 * Create a new Defuddle instance
	 *
	 * This constructor is the single context-creation entry (RFC-2101 Story C):
	 * it builds the ProcessingContext via `createProcessingContext`, resolves
	 * the effective URL (explicit options.url > document URL > none), and merges
	 * the default options once. `parseInternal` only consumes the merged values.
	 * Structured invalid input throws `DefuddleInputError`.
	 *
	 * @param doc - The document to parse
	 * @param options - Options for parsing
	 */
	constructor(doc: Document, options: DefuddleOptions = {}) {
		const contextResult = createProcessingContext({
			document: doc,
			url: normalizeExplicitUrl(options.url)
		});
		if (!contextResult.ok) {
			throw new DefuddleInputError(contextResult.error);
		}

		this.doc = doc;
		this.sourceDoc = doc;
		this.context = contextResult.context;
		this.options = {
			...DEFAULT_PARSE_OPTIONS,
			...options,
			url: contextResult.context.source.url
		};
		this.debug = options.debug || false;
	}

	/**
	 * Effective page URL resolved by the processing context
	 * (`explicit` > `document` > `none`); `undefined` when no URL was resolvable.
	 */
	get effectiveUrl(): string | undefined {
		return this.context.source.url;
	}

	/**
	 * Lazily extract and cache schema.org data. Must be called before
	 * parse() strips script tags from the document.
	 */
	private getSchemaOrgData(): unknown {
		if (!this._schemaOrgExtracted) {
			this._schemaOrgData = this._extractSchemaOrgData(this.doc);
			this._schemaOrgExtracted = true;
		}
		return this._schemaOrgData;
	}

	/**
	 * Parse the document and extract its main content
	 */
	parse(): DefuddleResponse {
		// RFC-2102 Story B: take ownership of a working document before any
		// mutation — srcSet normalization, noscript/lazy image resolution,
		// removeImages, and every later pipeline stage write only to the
		// clone. The caller's document is read-only from here on; clone
		// failures throw a structured error and never fall back to mutating
		// the source.
		// Story C: the ownership clone is timed here so the `cloneDocument`
		// profile entry can report it (folded in by parseInternal).
		const doProfile = this.options.profile ?? false;
		const entryCloneStart = doProfile ? performance.now() : 0;
		const cloneResult = cloneDocument(this.sourceDoc);
		const entryCloneMs = doProfile ? Math.round(performance.now() - entryCloneStart) : 0;
		if (!cloneResult.ok) {
			throw new DefuddleCloneError(cloneResult.error);
		}
		this.doc = cloneResult.document;
		this._entryCloneMs = entryCloneMs;

		// Prepare the working document before any structural mutation (srcSet
		// normalization, noscript/lazy image resolution, removeImages): the
		// shadow DOM read must come from the caller's read-only document (cloneNode
		// does not copy attached shadow roots), and the source→working mapping
		// is only exact while the working copy is still pristine. Streaming SSR
		// resolution runs on the fully flattened light-DOM tree.
		prepareDocument(this.doc, {
			passes: [createShadowDomPass(this.sourceDoc), createStreamingSsrPass()]
		});

		// Normalize non-standard attribute casing (e.g. React SSR outputs
		// "srcSet" instead of "srcset") before any image processing.
		if (this.doc.body) {
			this._normalizeAttributes(this.doc.body);
			this._resolveNoscriptImages(this.doc.body);
		}

		// Try first with default settings
		let result = this.parseInternal();

		// If result has very little content, try again without clutter removal
		if (result.wordCount < 200) {
			this._log('Initial parse returned very little content, trying again');
			const retryResult = this.parseInternal({
				removePartialSelectors: false
			});

			// Only use the retry if it produces significantly more content.
			// A small increase likely means partial selectors correctly removed
			// clutter (author blocks, related articles, etc.) from a short article.
			// A large increase (2x+) suggests partial selectors were too aggressive.
			if (retryResult.wordCount > result.wordCount * 2) {
				this._log('Retry produced more content');
				result = retryResult;
			}
		}

		// If still very little content, the page may be an index/listing page
		// or a page that reveals content at runtime from a hidden wrapper.
		// Retry once with hidden-element removal disabled.
		if (result.wordCount < 50) {
			this._log('Still very little content, retrying without hidden-element removal');
			const hiddenRetry = this.parseInternal({
				removeHiddenElements: false
			});
			if (hiddenRetry.wordCount > result.wordCount * 2) {
				this._log('Hidden-element retry produced more content');
				result = hiddenRetry;
			}

			// Try targeting the largest hidden subtree directly to avoid body-level
			// leftovers (e.g. FPS counters) when hidden content is the real article.
			const hiddenSelector = this.findLargestHiddenContentSelector();
			if (hiddenSelector) {
				this._log('Retrying with hidden content selector:', hiddenSelector);
				const hiddenSelectorRetry = this.parseInternal({
					removeHiddenElements: false,
					removePartialSelectors: false,
					contentSelector: hiddenSelector
				});
				if (
					hiddenSelectorRetry.wordCount > result.wordCount ||
					(
						hiddenSelectorRetry.wordCount > Math.max(20, result.wordCount * 0.7) &&
						hiddenSelectorRetry.content.length < result.content.length
					)
				) {
					this._log('Hidden-selector retry produced better focused content');
					result = hiddenSelectorRetry;
				}
			}
		}

		// If still very little content, the page may be an index/listing page
		// where card elements were scored as non-content or removed by partial
		// selectors (e.g. "post-preview"). Retry with both disabled.
		if (result.wordCount < 50) {
			this._log('Still very little content, retrying without scoring/partial selectors (possible index page)');
			const indexRetry = this.parseInternal({
				removeLowScoring: false,
				removePartialSelectors: false,
				removeContentPatterns: false
			});
			if (indexRetry.wordCount > result.wordCount) {
				this._log('Index page retry produced more content');
				result = indexRetry;
			}
		}

		// If schema.org has text content that is significantly longer than what we
		// extracted, the scorer likely picked the wrong element from a feed page.
		// Use a 1.5x threshold to avoid triggering when the difference is small
		// (e.g. just related-content link text removed).
		const schemaText = this._getSchemaText(result.schemaOrgData);
		if (schemaText && this.countHtmlWords(schemaText) > result.wordCount * 1.5) {
			// Re-extract from a sanitized clone so dangerous elements and URI
			// attributes (e.g. data:text/html in an img src) in the matched
			// element are stripped before the retry search, without corrupting
			// the working document for any later attempt. Mobile styles / small
			// images were cached during the first parse, so the clone (which has
			// no window) doesn't need to be re-measured.
			const liveDoc = this.doc;
			const safeDoc = liveDoc.cloneNode(true) as Document;
			this._stripUnsafeElements(safeDoc.body);
			this.doc = safeDoc;
			try {
				const bestMatch = this._findElementBySchemaText(this.doc.body, schemaText);
				if (bestMatch) {
					// Re-run the full pipeline with the schema-identified element as the
					// content root so it benefits from the same cleanup as normal extraction.
					const selector = this.getElementSelector(bestMatch);
					this._log('Schema.org suggests a better content element, retrying with selector:', selector);
					const schemaRetry = this.parseInternal({ contentSelector: selector });
					result = schemaRetry;
				} else {
					this._log('Using schema.org text as content (DOM element not found)');
					const safeSchemaHtml = this._sanitizeExtractorHtml(schemaText);
					result.content = safeSchemaHtml;
					result.wordCount = this.countHtmlWords(safeSchemaHtml);
				}
			} finally {
				this.doc = liveDoc;
			}
		}

		return result;
	}

	/**
	 * Extract text content from schema.org data (e.g. SocialMediaPosting, Article)
	 */
	private _getSchemaText(schemaOrgData: unknown, depth: number = 0): string {
		if (!schemaOrgData || depth > 10) return '';

		const items = Array.isArray(schemaOrgData) ? schemaOrgData : [schemaOrgData];
		for (const item of items) {
			// Recurse into nested arrays
			if (Array.isArray(item)) {
				const found = this._getSchemaText(item, depth + 1);
				if (found) return found;
				continue;
			}
			if (isRecord(item) && typeof item.text === 'string') {
				return item.text;
			}
			if (isRecord(item) && typeof item.articleBody === 'string') {
				return item.articleBody;
			}
			// Traverse @graph arrays (common in JSON-LD with multiple entities)
			if (isRecord(item) && Array.isArray(item['@graph'])) {
				const found = this._getSchemaText(item['@graph'], depth + 1);
				if (found) return found;
			}
		}
		return '';
	}

	/**
	 * Serialize the body for the fallback/error paths, where extraction found
	 * no content and we return the whole body. Sanitizes a CLONE so the
	 * caller's live document is never mutated — stripping elements from the
	 * live page (e.g. its <style> blocks) would destroy its layout. The normal
	 * extraction pipeline already removes script/style/etc. via EXACT_SELECTORS,
	 * so only these raw-body paths need to sanitize here.
	 */
	private _serializeFallbackBody(): string {
		if (!this.doc.body) return '';
		const safeBody = this.doc.body.cloneNode(true) as HTMLElement;
		this._stripUnsafeElements(safeBody);
		return this.resolveContentUrls(serializeHTML(safeBody));
	}

	/**
	 * Remove dangerous elements and attributes from the given body element.
	 * Returns true when the supplied root is itself unsafe and must not be
	 * serialized by the caller.
	 */
	private _stripUnsafeElements(body: HTMLElement | null): boolean {
		if (!body) return false;

		// querySelectorAll omits the root; neutralize it and let the caller omit it.
		const unsafeRoot = this._isUnsafeElement(body);
		if (unsafeRoot) {
			this._neutralizeUnsafeElement(body);
		}

		// Remove dangerous elements. Iframes are kept — same-origin policy
		// isolates them, and they're widely used for legitimate media embeds.
		// Dangerous iframe attributes (srcdoc, javascript: src) are stripped
		// in the attribute pass below. Math scripts are preserved for LaTeX
		// content (matching the EXACT_SELECTORS approach). SVG <style> is
		// removed too: CSS @import / url() inside it can fetch external
		// resources from the reader's IP. applySvgFallbackStyles in
		// standardize.ts reconstructs basic fill/stroke from class names.
		// Remove SVG SMIL elements that can mutate sanitized URL attributes.
		// Template fragments evade descendant traversal and can cause mutation XSS.
		const dangerousElements = body.querySelectorAll(
			'script:not([type^="math/"]), style, noscript, template, frame, frameset, object, embed, applet, base, ' +
			'animate, set, animatemotion, animatetransform, animatecolor, discard, ' +
			'animateMotion, animateTransform, animateColor'
		);
		for (const el of dangerousElements) {
			el.remove();
		}

		// Remove event handler attributes, dangerous URIs, and srcdoc.
		// Includes the root itself: on the main content path `body` is the
		// content element and is serialized via outerHTML, so its own
		// attributes end up in the output.
		const allElements = [body, ...Array.from(body.querySelectorAll('*'))];
		for (const el of allElements) {
			for (const attr of Array.from(el.attributes)) {
				const name = attr.name.toLowerCase();
				if (name.startsWith('on')) {
					el.removeAttribute(attr.name);
				} else if (name === 'srcdoc') {
					el.removeAttribute(attr.name);
				} else if (['href', 'src', 'action', 'formaction', 'xlink:href'].includes(name)) {
					// data:image/* is allowed for inline images, but an SVG document
					// in an iframe can run script — so no data: URI is allowed as an
					// iframe src.
					const allowInlineImage = !(name === 'src' && el.tagName === 'IFRAME');
					if (isDangerousUrl(attr.value, allowInlineImage)) {
						el.removeAttribute(attr.name);
					}
				}
			}
		}

		return unsafeRoot;
	}

	private _isUnsafeElement(el: Element): boolean {
		const tag = el.tagName.toUpperCase();
		// Math scripts are preserved for LaTeX content, matching the sweep.
		if (tag === 'SCRIPT') return !(el.getAttribute('type') || '').toLowerCase().startsWith('math/');
		return UNSAFE_ELEMENT_TAGS.has(tag);
	}

	/** Remove attributes, children, and inert template content from an unsafe root. */
	private _neutralizeUnsafeElement(el: Element): void {
		for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
		while (el.firstChild) el.removeChild(el.firstChild);
		const content = (el as HTMLTemplateElement).content;
		if (content) {
			while (content.firstChild) content.removeChild(content.firstChild);
		}
	}

	/**
	 * Replace base64 placeholder images with real URLs from <noscript> fallbacks.
	 * Next.js (data-nimg) renders a tiny base64 gif as src with the real image
	 * only inside a <noscript> sibling. This promotes the real URL before
	 * noscript elements are stripped.
	 */

	/**
	 * Remove duplicate images within figures and adjacent elements, keeping
	 * the highest resolution version. Handles Reader mode and lazy-loading
	 * hydration creating a second copy alongside the original.
	 */
	private _deduplicateImages(body: Element): void {
		for (const figure of body.querySelectorAll('figure')) {
			const figImgs = Array.from(figure.querySelectorAll('img'))
				.filter(img => !img.closest('noscript') && img.parentElement);
			if (figImgs.length < 2) continue;

			// Group by alt text; empty-alt images share one group
			const groups = new Map<string | null, Element[]>();
			for (const img of figImgs) {
				const src = img.getAttribute('src') || '';
				if (!src || src.startsWith('data:')) continue;
				const key = (img.getAttribute('alt') || '').trim() || null;
				const group = groups.get(key) || [];
				group.push(img);
				groups.set(key, group);
			}

			for (const [key, group] of groups) {
				if (group.length < 2) continue;
				const firstImage = group[0];
				if (!firstImage) continue;
				// Same-src images with alt text are legitimate repeats, not dupes
				if (key !== null && group.every(img => img.getAttribute('src') === firstImage.getAttribute('src'))) continue;
				this._keepBestImage(group);
			}
		}

		// Also deduplicate images outside figures that are the same image rendered
		// twice by lazy-load hydration: a placeholder/low-res copy *alongside* the
		// real one. Only collapse when the two <img> are genuinely adjacent in the
		// DOM — distinct article images separated by text are real content even when
		// they share generic or boilerplate alt text (e.g. alt="image", or a CMS that
		// reuses the article title as alt), so they must be kept (#286).
		const imgs = Array.from(body.querySelectorAll('img'));
		for (let i = 0; i < imgs.length - 1; i++) {
			const img = imgs[i];
			if (!img) continue;
			if (!img.parentElement) continue; // already removed as a loser
			if (img.closest('noscript') || img.closest('figure')) continue;

			const alt = (img.getAttribute('alt') || '').trim();
			if (!alt) continue;
			const src = img.getAttribute('src') || '';
			if (!src || src.startsWith('data:')) continue;

			const other = imgs[i + 1];
			if (!other) continue;
			if (!other.parentElement) continue;
			if (other.closest('noscript') || other.closest('figure')) continue;

			if ((other.getAttribute('alt') || '').trim() !== alt) continue;
			const otherSrc = other.getAttribute('src') || '';
			if (!otherSrc || otherSrc.startsWith('data:')) continue;
			if (otherSrc === src) continue; // legitimate repeat (same image twice)

			// Require true adjacency: only whitespace/wrapper markup between them.
			if (!this._noVisibleContentBetween(img, other)) continue;

			this._keepBestImage([img, other]);
		}

		// Remove lightbox duplicate images: a standalone <img> whose src matches
		// the href of a sibling <a> that already contains its own <img>.
		// Pattern: <a href="full.jpg"><img src="thumb.jpg"></a><img src="full.jpg">
		for (const img of Array.from(body.querySelectorAll('img'))) {
			if (!img.parentElement) continue;
			if (img.closest('a, figure, noscript')) continue;

			const src = img.getAttribute('src') || '';
			if (!src || src.startsWith('data:')) continue;

			const parent = img.parentElement;
			const normalizedSrc = this._normalizeSrc(src);
			for (const link of parent.querySelectorAll(':scope > a[href]')) {
				if (!link.querySelector('img')) continue;
				const href = link.getAttribute('href') || '';
				if (normalizedSrc === this._normalizeSrc(href)) {
					img.remove();
					break;
				}
			}
		}
	}

	private _keepBestImage(group: Element[]): void {
		let best = group[0];
		if (!best) return;
		for (let i = 1; i < group.length; i++) {
			const candidate = group[i];
			if (!candidate) continue;
			const winner = this._pickBestImage(best, candidate);
			(winner === best ? candidate : best).remove();
			best = winner;
		}
	}

	/**
	 * True when nothing but whitespace and wrapper markup sits between `a` and `b`
	 * in document order (`a` must precede `b`). Used to confirm two <img> are a
	 * genuine lazy-load duplicate pair rather than distinct images separated by text.
	 */
	private _noVisibleContentBetween(a: Node, b: Node): boolean {
		const next = (node: Node | null): Node | null => {
			if (!node) return null;
			if (node.firstChild) return node.firstChild;
			let n: Node | null = node;
			while (n) {
				if (n.nextSibling) return n.nextSibling;
				n = n.parentNode;
			}
			return null;
		};
		const TEXT_NODE = 3;
		for (let node = next(a); node && node !== b; node = next(node)) {
			if (node.nodeType === TEXT_NODE) {
				if ((node.textContent || '').trim()) return false;
			}
		}
		return true;
	}

	/** Strip protocol and query string for loose URL comparison. */
	private _normalizeSrc(url: string): string {
		return url.replace(/^https?:\/\//, '').split('?')[0] || '';
	}

	/**
	 * Remove the cover/hero image from content when it matches the page's
	 * metadata image (og:image). The image is already captured as result.image;
	 * keeping it inline duplicates information.
	 * Only removes when the image is not inside a figure with a caption
	 * (captioned figures are intentional content references).
	 * Returns the highest-resolution URL from the image's srcset (if available)
	 * so callers can upgrade the metadata image.
	 */
	private _removeCoverImage(body: Element, metadataImage: string): string | undefined {
		if (!metadataImage) return;

		const metaNorm = this._normalizeSrc(metadataImage);

		for (const img of body.querySelectorAll('img')) {
			const src = img.getAttribute('src') || '';
			if (!src || src.startsWith('data:')) continue;
			if (this._normalizeSrc(src) !== metaNorm) continue;

			const bestUrl = this._getLargestImageSrc(img);

			// Don't remove if inside a figure with a caption (intentional content use)
			const figure = img.closest('figure');
			if (figure && figure.querySelector('figcaption')) return bestUrl;

			img.remove();
			return bestUrl;
		}
	}

	// Matches width hints in CDN image URLs:
	//   imgproxy:    /width:1300/  or /w:1300/
	//   Cloudinary:  /w_1300/ or ,w_1300,
	//   Query param: ?w=1300 or &width=1300 or ?width=1300
	//   Next.js:     ?w=1300
	private static _urlWidthPattern = /(?:width[=:/]|[/,?&]w[_:=])(\d+)/;

	private _pickBestImage(a: Element, b: Element): Element {
		// Tier 1: prefer images with srcset or inside <picture>
		const tierA = a.getAttribute('srcset') ? 2 : a.closest('picture') ? 1 : 0;
		const tierB = b.getAttribute('srcset') ? 2 : b.closest('picture') ? 1 : 0;
		if (tierA !== tierB) return tierA > tierB ? a : b;

		// Tier 2: compare URL width hints within the same tier
		const widthA = Defuddle._urlWidth(a);
		const widthB = Defuddle._urlWidth(b);
		if (widthA !== widthB) return widthA > widthB ? a : b;

		return a;
	}

	private static _urlWidth(img: Element): number {
		const src = img.getAttribute('src') || '';
		const m = src.match(Defuddle._urlWidthPattern);
		return m?.[1] ? parseInt(m[1], 10) : 0;
	}

	/**
	 * Rename non-standard HTML attributes to their canonical lowercase forms.
	 * React SSR outputs camelCase attributes like "srcSet" that some DOM
	 * parsers (e.g. linkedom) preserve verbatim instead of lowercasing.
	 */
	private _normalizeAttributes(body: Element): void {
		const renames: [string, string][] = [['srcSet', 'srcset']];
		const elements = body.querySelectorAll('img, source');
		for (const el of elements) {
			for (const [from, to] of renames) {
				const value = el.getAttribute(from);
				if (value !== null) {
					el.removeAttribute(from);
					el.setAttribute(to, value);
				}
			}
		}
	}

	private _resolveNoscriptImages(body: Element): void {
		const noscripts = body.querySelectorAll('noscript');
		for (const noscript of noscripts) {
			// Try direct child query first (linkedom parses noscript children).
			// In browsers with JS enabled, noscript content is raw text:
			// innerHTML is entity-encoded, textContent has the raw HTML.
			let noscriptImg = noscript.querySelector('img');
			if (!noscriptImg) {
				let html = noscript.innerHTML || '';
				if (!html.includes('<img')) {
					html = noscript.textContent || '';
				}
				if (!html.includes('<img')) continue;
				const fragment = parseHTML(this.doc, html);
				noscriptImg = fragment.querySelector('img');
			}
			if (!noscriptImg) continue;

			const realSrc = noscriptImg.getAttribute('src') || '';
			if (!realSrc || realSrc.startsWith('data:')) continue;

			const alt = noscriptImg.getAttribute('alt');
			const parent = noscript.parentElement;
			if (!parent) continue;

			let matched = false;
			const siblingImgs = parent.querySelectorAll(':scope > img');
			for (const img of siblingImgs) {
				const src = img.getAttribute('src') || '';
				if (!src.startsWith('data:')) continue;
				// Match by alt text; require a non-empty alt to avoid false matches
				if (!alt || img.getAttribute('alt') !== alt) continue;

				img.setAttribute('src', realSrc);
				const srcset = noscriptImg.getAttribute('srcset') || '';
				if (srcset) {
					img.setAttribute('srcset', srcset);
				}
				matched = true;
				break;
			}

			// No matching sibling img — promote the noscript img directly.
			// Only promote inside lazy-loading contexts (not tracking pixels)
			// and only when no JS-hydrated image already exists.
			// Exclude noscript children from the check — linkedom parses them
			// as real elements.
			if (!matched && this._isLazyImageContext(noscript)) {
				const container = noscript.closest('figure') || parent;
				const existingImgs = container.querySelectorAll('img');
				let hasRealImage = false;
				for (const img of existingImgs) {
					if (img.closest('noscript')) continue;
					const src = img.getAttribute('src') || '';
					if (src && !src.startsWith('data:')) {
						hasRealImage = true;
						break;
					}
				}
				if (!hasRealImage) {
					const promotedImg = noscriptImg.cloneNode(true) as Element;
					parent.insertBefore(promotedImg, noscript);
				}
			}
		}
	}

	/**
	 * Detect whether a <noscript> is inside a lazy-loading image wrapper
	 * (vs. a standalone tracking pixel that should not be promoted).
	 */
	private _isLazyImageContext(noscript: Element): boolean {
		if (noscript.closest('figure')) return true;

		const parent = noscript.parentElement;
		if (parent) {
			for (const sibling of parent.children) {
				if (sibling === noscript) continue;
				if (getClassName(sibling).toLowerCase().includes('lazy')) return true;
			}
			const parentCls = getClassName(parent).toLowerCase();
			if (parentCls.includes('image') || parentCls.includes('img') ||
				parentCls.includes('picture') || parentCls.includes('photo') ||
				parentCls.includes('media')) return true;
		}

		return false;
	}

	/**
	 * Find the smallest DOM element whose text contains the search phrase
	 * and whose word count is at least 80% of the expected count.
	 * Shared by _findSchemaContentElement and _findContentBySchemaText.
	 */
	private _findElementBySchemaText(root: Element, schemaText: string): Element | null {
		const firstPara = schemaText.split(/\n\s*\n/)[0]?.trim() || '';
		const searchPhrase = firstPara.substring(0, 100).trim();
		if (!searchPhrase) return null;

		const schemaWordCount = countWords(schemaText);
		let bestMatch: Element | null = null;
		let bestSize = Infinity;

		const allElements = root.querySelectorAll('*');
		for (const el of allElements) {
			if (el === root) continue;

			const elText = el.textContent || '';
			if (!elText.includes(searchPhrase)) continue;

			const elWords = countWords(elText);
			if (elWords >= schemaWordCount * 0.8 && elWords < bestSize) {
				bestSize = elWords;
				bestMatch = el;
			}
		}

		return bestMatch;
	}


	private findLargestHiddenContentSelector(): string | undefined {
		const body = this.doc.body;
		if (!body) return undefined;

		const candidates = Array.from(
			body.querySelectorAll(HIDDEN_EXACT_SKIP_SELECTOR)
		).filter(el => {
			const className = el.getAttribute('class') || '';
			return !className.includes('math');
		});

		let best: Element | null = null;
		let bestWords = 0;
		for (const el of candidates) {
			const words = countWords(el.textContent || '');
			if (words > bestWords) {
				best = el;
				bestWords = words;
			}
		}

		if (!best || bestWords < 30) return undefined;
		return this.getElementSelector(best);
	}

	/**
	 * Get the largest available src from an img element,
	 * checking srcset for higher-resolution versions.
	 */
	private _getLargestImageSrc(img: Element): string {
		const srcset = img.getAttribute('srcset') || '';
		if (!srcset) return img.getAttribute('src') || '';

		// Parse srcset entries: each ends with a width descriptor (e.g. "424w")
		// URLs may contain commas (e.g. Substack CDN), so split on width descriptors
		const entryPattern = /(.+?)\s+(\d+(?:\.\d+)?)w/g;
		let bestUrl = '';
		let bestWidth = 0;
		let match;
		let lastIndex = 0;

		while ((match = entryPattern.exec(srcset)) !== null) {
			const rawUrl = match[1];
			const rawWidth = match[2];
			if (!rawUrl || !rawWidth) continue;
			let url = rawUrl.trim();
			if (lastIndex > 0) {
				url = url.replace(/^,\s*/, '');
			}
			lastIndex = entryPattern.lastIndex;

			const width = parseFloat(rawWidth);
			if (url && width > bestWidth) {
				bestWidth = width;
				bestUrl = url;
			}
		}

		let url = bestUrl || img.getAttribute('src') || '';

		// Strip CDN width/crop constraints to get the full resolution image
		// (e.g. Cloudinary-style params: ,w_852,c_limit → removed)
		url = url.replace(/,w_\d+/g, '').replace(/,c_\w+/g, '');

		return url;
	}

	/**
	 * Parse the document asynchronously. Checks for extractors that prefer
	 * async (e.g. YouTube transcripts) before sync, then falls back to async
	 * extractors if sync parse yields no content.
	 */
	async parseAsync(): Promise<DefuddleResponse> {
		if (this.options.useAsync !== false) {
			const asyncResult = await this.tryAsyncExtractor(
				ExtractorRegistry.findPreferredAsyncExtractor.bind(ExtractorRegistry)
			);
			if (asyncResult) return asyncResult;
		}

		const result = this.parse();

		if (result.wordCount > 0 || this.options.useAsync === false) {
			return result;
		}

		return (await this.tryAsyncExtractor(
			ExtractorRegistry.findAsyncExtractor.bind(ExtractorRegistry)
		)) ?? result;
	}

	/**
	 * Fetch only async variables (e.g. transcript) without re-parsing.
	 * Safe to call after parse() — uses cached schema.org data since
	 * parse() strips script tags from the document.
	 */
	async fetchAsyncVariables(): Promise<{ [key: string]: string } | null> {
		if (this.options.useAsync === false) return null;

		try {
			const url = this.options.url || this.doc.URL;
			const schemaOrgData = this.getSchemaOrgData();
			const extractorOpts: ExtractorOptions = { includeReplies: this.options.includeReplies ?? 'extractors', language: this.options.language, fetch: this.options.fetch };
			const extractor = ExtractorRegistry.findPreferredAsyncExtractor(this.doc, url, schemaOrgData, extractorOpts);

			if (extractor) {
				const extracted = await extractor.extractAsync();
				return this.getExtractorVariables(extracted.variables) || null;
			}
		} catch (error) {
			console.error('Defuddle', 'Error fetching async variables:', error);
		}

		return null;
	}

	private async tryAsyncExtractor(
		finder: (document: Document, url: string, schemaOrgData?: unknown, options?: ExtractorOptions) => BaseExtractor | null
	): Promise<DefuddleResponse | null> {
		try {
			const url = this.options.url || this.doc.URL;
			const schemaOrgData = this.getSchemaOrgData();
			const extractorOpts: ExtractorOptions = { includeReplies: this.options.includeReplies ?? 'extractors', language: this.options.language, fetch: this.options.fetch };
			const extractor = finder(this.doc, url, schemaOrgData, extractorOpts);

			if (extractor) {
				const startTime = Date.now();
				const extracted = await extractor.extractAsync();
				const pageMetaTags = this._collectMetaTags();
				const metadata = MetadataExtractor.extract(this.doc, schemaOrgData, pageMetaTags, url);
				return this.buildExtractorResponse(extracted, metadata, startTime, extractor, pageMetaTags);
			}
		} catch (error) {
			console.error('Defuddle', 'Error in async extraction:', error);
		}

		return null;
	}

	/**
	 * Internal parse method that does the actual work
	 */
	private parseInternal(overrideOptions: Partial<DefuddleOptions> = {}): DefuddleResponse {
		const startTime = Date.now();
		const profile: Record<string, number> = {};
		const doProfile = this.options.profile ?? false;
		const profileStep = <T>(name: string, fn: () => T): T => {
			if (!doProfile) return fn();
			const t = performance.now();
			const result = fn();
			profile[name] = Math.round(performance.now() - t);
			return result;
		};

		// Guard against empty/broken documents (e.g. empty HTML, bot-blocked pages)
		if (!this.doc.documentElement) {
			const url = this.options.url || '';
			return {
				content: '',
				title: '',
				description: '',
				domain: url ? new URL(url).hostname : '',
				favicon: '',
				image: '',
				language: '',
				parseTime: Date.now() - startTime,
				published: '',
				author: '',
				site: '',
				schemaOrgData: null,
				wordCount: 0,
			};
		}

		let options = {
			...this.options,
			...overrideOptions
		};
		// RFC-2203 Story C: removal diagnostics are collected through an injected
		// sink instead of a shared debug array. Disabled (debug off) it is fully
		// inert; enabled it aggregates bounded, credential-free events and
		// projects them back onto the legacy `DebugInfo.removals` shape at export.
		const removalSink = createRemovalDiagnosticsSink(this.debug);

		// Extract schema.org data (cached — must happen before _stripUnsafeElements removes scripts)
		const schemaOrgData = this.getSchemaOrgData();

		// Cache meta tags and metadata across retries
		if (!this._metaTags) {
			this._metaTags = this._collectMetaTags();
		}
		const pageMetaTags = this._metaTags;

		if (!this._metadata) {
			this._metadata = MetadataExtractor.extract(this.doc, schemaOrgData, pageMetaTags, options.url);
		}
		const metadata = this._metadata;

		if (options.removeImages) {
			this.removeImages(this.doc);
		}

		// RFC-2201 Story C: extractor metadata for the selector/fallback stage
		// path. Set once the legacy source adapter classifies an extractor's
		// output; merged into whatever this invocation returns (main result,
		// fallback body, or error result) exactly like the historical
		// recursive-call wrapper did.
		let extractorStage: ExtractorStageMerge | undefined;

		try {
			// Use site-specific extractor first, if there is one
			const url = options.url || this.doc.URL;
			const extractorOpts: ExtractorOptions = {
				includeReplies: options.includeReplies as ExtractorOptions['includeReplies'],
				language: options.language,
				fetch: options.fetch,
			};
			const extractor = ExtractorRegistry.findExtractor(this.doc, url, schemaOrgData, extractorOpts);
			if (extractor && extractor.canExtract()) {
				const extracted = extractor.extract();
				// RFC-2201 Story C: arm the selector-path metadata merge BEFORE
				// adapting. A structurally invalid selector throws inside
				// adaptLegacyExtractorSource; historically the recursive pipeline
				// attempt caught that failure and still merged extractor
				// variables/extractorType onto its error result, so the merge must
				// be armed before the adapter can throw. The html path (no
				// contentSelector) never arms it and returns below untouched.
				if (extracted.contentSelector) {
					extractorStage = {
						variables: extracted.variables,
						extractorType: extractor.constructor.name.replace('Extractor', '').toLowerCase()
					};
				}
				// Classify the legacy source explicitly. The html input keeps the
				// direct extractor response path; selector and fallback inputs stay
				// in this invocation and flow through the shared cleanup pipeline
				// below — no recursive parseInternal re-entry, and the top-level
				// retry strategy in parse() is untouched.
				const stageInput = adaptLegacyExtractorSource(this.doc, extracted);
				if (stageInput.kind === 'html') {
					return this.buildExtractorResponse(extracted, metadata, startTime, extractor, pageMetaTags);
				}

				// kind === 'selector' | 'fallback'. Historical semantics: the
				// extractor-owned selector enters the cleanup pipeline with scoring
				// and hidden-element removal disabled, and all retry overrides are
				// dropped — the recursive call used to rebuild its options from
				// this.options plus exactly these keys. On a selector miss the
				// lookup below finds nothing and automatic content location takes
				// over with the same forced options.
				options = {
					...this.options,
					contentSelector: stageInput.contentSelector,
					removeLowScoring: false,
					removeHiddenElements: false,
				};
			}

			// Continue if there is no extractor...

			// Evaluate mobile styles on the live source document: the working
		// clone carries no CSSOM (styleSheets) of its own (cached across retries).
			if (!this._mobileStyles) {
				this._mobileStyles = this._evaluateMediaQueries(this.sourceDoc);
			}
			const mobileStyles = this._mobileStyles;

			// Measure small images on the live source document: computed layout
		// needs the source's window, which clones do not carry (cached across
		// retries; removal itself runs on the clone by attribute match).
			if (!this._smallImages) {
				this._smallImages = findSmallImages(this.sourceDoc, this.debug);
			}
			const smallImages = this._smallImages;

			// Clone document. When profiling, fold in the entry ownership clone
			// timed in parse() (RFC-2102 Story C) so `cloneDocument` reports the
			// total cloning cost behind the returned result.
			const clone = profileStep('cloneDocument', (): Document => {
				const clonedDocument = this.doc.cloneNode(true) as Document;
				// Merge adjacent text nodes that some DOM implementations (e.g. linkedom)
				// create when parsing HTML entities like &#39;
				clonedDocument.body?.normalize();
				return clonedDocument;
			});
			if (doProfile) {
				profile.cloneDocument = (profile.cloneDocument ?? 0) + this._entryCloneMs;
			}

			// Shadow DOM flattening and streaming SSR resolution already ran once
			// on the working document at parse() entry (prepareDocument); the
			// per-attempt clone inherits those results, so per-retry preparation
			// is skipped to avoid repeating it on every attempt.

			// Apply mobile styles to clone
			profileStep('applyMobileStyles', () => this.applyMobileStyles(clone, mobileStyles));

			// RFC-2202 Story B: from here on, the five legacy extraction steps
			// (find/recover/filter/normalize/export) are sequenced by the pure
			// core orchestrator through a compat adapter. The adapter wraps each
			// step exactly as it ran inline — same order, same profileStep keys,
			// same debug removals, same fallback paths — so the public output is
			// unchanged; only the sequencing moved into the core.
			return this.runOrchestratedPipeline({
				clone,
				options,
				metadata,
				schemaOrgData,
				smallImages,
				removalSink,
				profileStep,
				profile,
				doProfile,
				startTime,
				pageMetaTags,
				extractorStage
			});
		} catch (error) {
			console.error('Defuddle', 'Error processing document:', error);
			const errorContent = this._serializeFallbackBody();
			const endTime = Date.now();
			const errorResult: DefuddleResponse = {
				content: errorContent,
				...metadata,
				wordCount: this.countHtmlWords(errorContent),
				parseTime: Math.round(endTime - startTime),
				metaTags: pageMetaTags
			};
			return extractorStage ? this.withExtractorStageMetadata(errorResult, extractorStage) : errorResult;
		}
	}

	/**
	 * RFC-2202 Story B compat adapter: expose the five legacy parseInternal
	 * steps (find/recover/filter/normalize/export) as stage ports for the pure
	 * core orchestrator.
	 *
	 * The mapping is deliberately mechanical — every port body is the verbatim
	 * legacy step sequence (same order, same profileStep keys, same debug
	 * removal accumulation, same fallback/error results), so routing through
	 * `runOrchestrator` changes nothing observable:
	 *
	 * - find: locate the main content element (contentSelector or scoring,
	 *   then data-defuddle expansion and schema.org text refinement).
	 * - recover: metadata-block removal plus footnote/callout recovery — the
	 *   steps that rescue content the removal passes would otherwise destroy.
	 * - filter: the removal passes (small images, hidden elements, selectors,
	 *   scoring, content patterns).
	 * - normalize: standardization, URL resolution, image dedupe/cover removal.
	 * - export: sanitize, serialize, and assemble the `DefuddleResponse`.
	 *
	 * No main content (`root === null`) reproduces the legacy early return:
	 * recover/filter/normalize pass through without touching the DOM and
	 * export emits the sanitized-body fallback result.
	 *
	 * The legacy path never issues skip directives, but each port's `skip`
	 * still has a defined meaning (the step's mutations do not run and the
	 * content passes through untouched) so the port contract stays total.
	 */
	private runOrchestratedPipeline(input: LegacyPipelineInput): DefuddleResponse {
		const source: StageSourceReference = {
			id: this.context.source.url ?? 'no-url',
			kind: this.context.source.urlSource
		};

		const find: StagePort<LegacyPipelineInput, LocatedContent<LegacyContentElement>> = {
			run: (pipeline) => {
				// Find main content
				const mainContent = pipeline.profileStep('findMainContent', (): Element | null => {
					let found: Element | null = null;
					if (pipeline.options.contentSelector) {
						found = pipeline.clone.querySelector(pipeline.options.contentSelector);
						this._log('Using contentSelector:', pipeline.options.contentSelector, found ? 'found' : 'not found');
					}
					if (!found) {
						found = this.findMainContent(pipeline.clone);
					}

					// If the selected element is inside defuddle extractor output,
					// expand to the whole container so post + comments stay together.
					if (found) {
						const defuddleAncestor = found.closest('[data-defuddle]');
						if (defuddleAncestor) {
							found = defuddleAncestor;
						}
					}

					// If we fell back to <body>, try using schema.org articleBody/text
					// to find a more specific content element within the DOM.
					if (found && found.tagName.toLowerCase() === 'body') {
						const schemaText = this._getSchemaText(pipeline.schemaOrgData);
						if (schemaText) {
							const schemaContent = this._findElementBySchemaText(pipeline.clone.body, schemaText);
							if (schemaContent) {
								this._log('Found content element via schema.org text');
								found = schemaContent;
							}
						}
					}
					return found;
				});

				return createLocatedContent(
					{
						root: mainContent,
						titleRoot: null,
						relatedRoots: [],
						confidence: mainContent ? 1 : 0,
						evidence: []
					},
					source
				);
			},
			// Skipping find locates nothing; export then emits the sanitized-body
			// fallback result, matching the legacy no-main-content path.
			skip: () =>
				createLocatedContent(
					{
						root: null,
						titleRoot: null,
						relatedRoots: [],
						confidence: 0,
						evidence: ['find-skipped']
					},
					source
				)
		};

		const recover: StagePort<LocatedContent<LegacyContentElement>, RecoveredContent<LegacyContentElement>> = {
			run: (previous) => {
				const contentElement = previous.payload.root;
				if (!contentElement) {
					return createRecoveredContent({ root: null, changes: [] }, previous);
				}
				const changes: string[] = [];

				// Remove h1-adjacent date/author metadata blocks from the content.
				// These are extracted as frontmatter but also appear in the body when a
				// wide container (e.g. <main>) is selected as the content element.
				input.profileStep('removeMetadataBlock', () => {
					if (input.metadata.published || input.metadata.author) {
						removeMetadataBlock(contentElement);
						changes.push('metadata-block');
					}
					// Remove <wbr> elements — word break opportunity hints that carry no
					// content but cause unwanted whitespace during standardization.
					contentElement.querySelectorAll('wbr').forEach(el => el.remove());
				});

				// Pull in footnote sections that live outside the main content element
				input.profileStep('adoptExternalFootnotes', () => {
					if (input.options.standardize) {
						this.adoptExternalFootnotes(contentElement, input.clone);
						changes.push('external-footnotes');
					}
				});

				// Standardize footnotes before cleanup (CSS sidenotes use display:none)
				input.profileStep('standardizeFootnotesCallouts', () => {
					if (input.options.standardize) {
						standardizeFootnotes(contentElement);
						standardizeCallouts(contentElement);
						changes.push('footnotes', 'callouts');
					}
				});

				// RFC-4402 Story C: recover the math family through the unified
				// `math.recover` handler before hidden-element removal so hidden
				// semantic copies are read while they still exist. This replaces the
				// legacy math branches that used to run in standardizeElements.
				input.profileStep('recoverMath', () => {
					if (input.options.standardize) {
						recoverMathFamily(contentElement, input.clone);
						changes.push('math');
					}
				});

				// RFC-4403 Story C: recover the code family through the unified
				// `code.recover` handler before hidden-element removal and before
				// class-based removals strip highlighter classes — that is when the
				// Story A evidence (language, gutters, captions) is still observable.
				// This replaces the legacy code branches that used to run in
				// standardizeElements (codeBlockRules, wrapPreformattedCode, the
				// code > pre nesting fix and mergeAdjacentVersoCodeBlocks).
				input.profileStep('recoverCode', () => {
					if (input.options.standardize) {
						recoverCodeFamily(contentElement, input.clone);
						changes.push('code');
					}
				});

				return createRecoveredContent({ root: contentElement, changes }, previous);
			},
			// Skipping recover leaves the located content untouched.
			skip: (previous) =>
				createRecoveredContent({ root: previous.payload.root, changes: [] }, previous)
		};

		const filter: StagePort<RecoveredContent<LegacyContentElement>, FilteredContent<LegacyContentElement>> = {
			run: (previous) => {
				const contentElement = previous.payload.root;
				if (!contentElement) {
					return createFilteredContent({ root: null, removedCount: 0 }, previous);
				}
				const removalsBefore = input.removalSink.size();

				// Remove small images
				input.profileStep('removeSmallImages', () => {
					if (input.options.removeSmallImages) {
						removeSmallImages(input.clone, input.smallImages, this.debug);
					}
				});

				// Remove hidden elements using computed styles
				input.profileStep('removeHiddenElements', () => {
					if (input.options.removeHiddenElements) {
						removeHiddenElements(input.clone, this.debug, input.removalSink);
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
							this.debug,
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
						ContentScorer.scoreAndRemove(input.clone, this.debug, input.removalSink, contentElement);
					}
				});

				// Remove elements by content patterns (read time, boilerplate, article cards)
				input.profileStep('removeByContentPattern', () => {
					if (input.options.removeContentPatterns) {
						const url = this.options.url || this.doc.URL || '';
						removeByContentPattern(contentElement, url, input.metadata.title || '', input.metadata.description || '', input.removalSink);
					}
				});

				return createFilteredContent(
					{ root: contentElement, removedCount: input.removalSink.size() - removalsBefore },
					previous
				);
			},
			// Skipping filter leaves the recovered content untouched.
			skip: (previous) =>
				createFilteredContent({ root: previous.payload.root, removedCount: 0 }, previous)
		};

		const normalize: StagePort<FilteredContent<LegacyContentElement>, NormalizedContent<LegacyContentElement>> = {
			run: (previous) => {
				const contentElement = previous.payload.root;
				if (!contentElement) {
					return createNormalizedContent({ root: null, html: '' }, previous);
				}

				// Normalize the main content. The doc argument preserves its historical
				// value — the caller's live document — because resolveSvgColors measures
				// CSS var() colors through the live window, which working clones lack.
				// Element factories accept either document.
				input.profileStep('standardizeContent', () => {
					if (input.options.standardize) {
						standardizeContent(contentElement, input.metadata, this.sourceDoc, this.debug, input.doProfile ? input.profile : undefined);
					}
				});

				// Resolve relative URLs to absolute
				input.profileStep('resolveRelativeUrls', () => this.resolveRelativeUrls(contentElement));

				// Remove duplicate images (same alt, different resolution)
				// after all image processing and URL resolution is complete
				this._deduplicateImages(contentElement);

				// Remove cover/hero image that duplicates the metadata image.
				// If the content image has a higher-resolution srcset URL, upgrade metadata.
				const bestCoverUrl = this._removeCoverImage(contentElement, input.metadata.image || '');
				if (bestCoverUrl) {
					input.metadata.image = bestCoverUrl;
				}

				// The final HTML is intentionally not serialized here: export must
				// sanitize the tree first (neutralizing an unsafe root strips its
				// id/class), so this field stays empty until export runs.
				return createNormalizedContent({ root: contentElement, html: '' }, previous);
			},
			// Skipping normalize leaves the filtered content untouched.
			skip: (previous) =>
				createNormalizedContent({ root: previous.payload.root, html: '' }, previous)
		};

		const exporter: StagePort<NormalizedContent<LegacyContentElement>, ExportedOutput<DefuddleResponse>> = {
			run: (previous) => {
				const mainContent = previous.payload.root;
				if (!mainContent) {
					// Legacy fallback path: nothing was located, return the whole
					// sanitized body (no debug/profile fields on this branch).
					return createExportedOutput(
						{ format: 'defuddle-response', value: this.buildBodyFallbackResponse(input) },
						previous
					);
				}

				// Neutralizing an unsafe root strips the selector's id/class.
				const debugSelector = this.debug ? this.getElementSelector(mainContent) : '';

				// Strip dangerous elements and URI attributes from the final output.
				// Runs unconditionally — the pipeline steps above are all optional, so
				// this is the only guaranteed sanitization boundary on this path.
				// Safe to mutate: mainContent belongs to the clone, not the live document.
				const unsafeContentRoot = this._stripUnsafeElements(mainContent as HTMLElement);

				// Never serialize an unsafe root, even after neutralization.
				const content = unsafeContentRoot ? '' : mainContent.outerHTML;
				const endTime = Date.now();

				const result: DefuddleResponse = {
					content,
					...input.metadata,
					wordCount: this.countHtmlWords(content),
					parseTime: Math.round(endTime - input.startTime),
					metaTags: input.pageMetaTags
				};

				if (this.debug) {
					const removals = input.removalSink.snapshot();
					// RFC-3301 Story C: aggregate the removal snapshot through the
					// DOM-free diagnostic aggregator (stable key/count/order) and
					// expose it additively; the legacy `removals` projection is kept
					// unchanged. Fully lazy: nothing runs when debug is off.
					const aggregator = createDiagnosticAggregator();
					aggregateRemovalSnapshot(aggregator, removals);
					result.debug = {
						contentSelector: debugSelector,
						removals,
						diagnostics: aggregator.snapshot()
					};
				}

				if (this.options.profile) {
					result.profile = input.profile;
				}

				return createExportedOutput(
					{
						format: 'defuddle-response',
						value: input.extractorStage
							? this.withExtractorStageMetadata(result, input.extractorStage)
							: result
					},
					previous
				);
			},
			// Skipping export cannot serialize the content element; emit the
			// sanitized-body fallback result instead. (Legacy never skips.)
			skip: (previous) =>
				createExportedOutput(
					{ format: 'defuddle-response', value: this.buildBodyFallbackResponse(input) },
					previous
				)
		};

		const ports: OrchestratorPorts<LegacyPipelineInput, LegacyContentElement, DefuddleResponse> = {
			find,
			recover,
			filter,
			normalize,
			export: exporter
		};

		// The legacy path never passes skip directives, so every stage runs
		// exactly once. Per-stage lifecycle states (`orchestrated.stages`) are
		// intentionally not surfaced in the legacy response to keep the public
		// output byte-identical.
		const orchestrated = runOrchestrator(input, ports);
		return orchestrated.output.payload.value;
	}

	/**
	 * Build the legacy no-content result: the whole (sanitized, URL-resolved)
	 * body with metadata. Shared by the export port's no-main-content branch
	 * and its skip branch; mirrors the historical early return, including the
	 * extractor-stage metadata merge and the absence of debug/profile fields.
	 */
	private buildBodyFallbackResponse(input: LegacyPipelineInput): DefuddleResponse {
		const fallbackContent = this._serializeFallbackBody();
		const endTime = Date.now();
		const fallbackResult: DefuddleResponse = {
			content: fallbackContent,
			...input.metadata,
			wordCount: this.countHtmlWords(fallbackContent),
			parseTime: Math.round(endTime - input.startTime),
			metaTags: input.pageMetaTags
		};
		return input.extractorStage
			? this.withExtractorStageMetadata(fallbackResult, input.extractorStage)
			: fallbackResult;
	}

	private countHtmlWords(content: string): number {
		// Strip HTML tags and decode common entities without DOM parsing
		const text = content
			.replace(/<[^>]*>/g, ' ')
			.replace(/&nbsp;/gi, ' ')
			.replace(/&amp;/gi, '&')
			.replace(/&lt;/gi, '<')
			.replace(/&gt;/gi, '>')
			.replace(/&quot;/gi, '"')
			.replace(/&#\d+;/g, ' ')
			.replace(/&\w+;/g, ' ');

		return countWords(text);
	}

	private _log(...args: unknown[]): void {
		if (this.debug) {
			console.log('Defuddle:', ...args);
		}
	}

	private _evaluateMediaQueries(doc: Document): StyleChange[] {
		const mobileStyles: StyleChange[] = [];
		const maxWidthRegex = /max-width[^:]*:\s*(\d+)/;

		try {
			if (!doc.styleSheets) return mobileStyles;

			// Get all styles, including inline styles
			const sheets = Array.from(doc.styleSheets).filter(sheet => {
				try {
					// Access rules once to check validity
					sheet.cssRules;
					return true;
				} catch (e) {
					// Expected error for cross-origin stylesheets or Node.js environment
					if (e instanceof DOMException && e.name === 'SecurityError') {
						return false;
					}
					return false;
				}
			});
			
			// Process all sheets in a single pass
			const mediaRules = sheets.flatMap(sheet => {
				try {
					// Check if we're in a browser environment where CSSMediaRule is available
					if (typeof CSSMediaRule === 'undefined') {
						return [];
					}

					return Array.from(sheet.cssRules)
						.filter((rule): rule is CSSMediaRule => 
							rule instanceof CSSMediaRule &&
							rule.conditionText.includes('max-width')
						);
				} catch (e) {
					if (this.debug) {
						console.warn('Defuddle: Failed to process stylesheet:', e);
					}
					return [];
				}
			});

			// Process all media rules in a single pass
			mediaRules.forEach(rule => {
				const match = rule.conditionText.match(maxWidthRegex);
				if (match?.[1]) {
					const maxWidth = parseInt(match[1]);
					
					if (MOBILE_WIDTH <= maxWidth) {
						// Batch process all style rules
						const styleRules = Array.from(rule.cssRules)
							.filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);

						styleRules.forEach(cssRule => {
							try {
								mobileStyles.push({
									selector: cssRule.selectorText,
									styles: cssRule.style.cssText
								});
							} catch (e) {
								if (this.debug) {
									console.warn('Defuddle: Failed to process CSS rule:', e);
								}
							}
						});
					}
				}
			});
		} catch (e) {
			console.error('Defuddle: Error evaluating media queries:', e);
		}

		return mobileStyles;
	}

	private applyMobileStyles(doc: Document, mobileStyles: StyleChange[]) {
		let appliedCount = 0;

		mobileStyles.forEach(({selector, styles}) => {
			try {
				const elements = doc.querySelectorAll(selector);
				elements.forEach(element => {
					element.setAttribute('style', 
						(element.getAttribute('style') || '') + styles
					);
					appliedCount++;
				});
			} catch (e) {
				console.error('Defuddle', 'Error applying styles for selector:', selector, e);
			}
		});

	}

	private removeImages(doc: Document) {
		const images = doc.getElementsByTagName('img');
		Array.from(images).forEach(image => {
			image.remove();
		});
	}

	private findMainContent(doc: Document): Element | null {
		// Find all potential content containers
		const candidates: { element: Element; score: number; selectorIndex: number }[] = [];

		ENTRY_POINT_ELEMENTS.forEach((selector, index) => {
			const elements = doc.querySelectorAll(selector);
			elements.forEach(element => {
				// Base score from selector priority (earlier = higher)
				let score = (ENTRY_POINT_ELEMENTS.length - index) * 40;

				// Add score based on content analysis
				score += ContentScorer.scoreElement(element);

				candidates.push({ element, score, selectorIndex: index });
			});
		});

		if (candidates.length === 0) {
			// Fall back to scoring block elements
			return this.findContentByScoring(doc);
		}

		// Sort by score descending
		candidates.sort((a, b) => b.score - a.score);

		if (this.debug) {
			this._log('Content candidates:', candidates.map(c => ({
				element: c.element.tagName,
				selector: this.getElementSelector(c.element),
				score: c.score
			})));
		}

		// If we only matched body, try table-based detection
		const top = candidates[0];
		if (!top) return this.findContentByScoring(doc);
		if (candidates.length === 1 && top.element.tagName.toLowerCase() === 'body') {
			const tableContent = this.findTableBasedContent(doc);
			if (tableContent) {
				return tableContent;
			}
		}

		// If the top candidate contains a child candidate that matched a
		// higher-priority selector, prefer the most specific (deepest) child.
		// This prevents e.g. <main> from winning over a contained <article>
		// just because sibling noise inflates the parent's content score.
		// Only prefer the child if it has meaningful content (>50 words),
		// otherwise it may be an empty card element (e.g. related article cards).
		// Skip this when the parent contains multiple children matching the
		// same selector — that indicates a listing/portfolio page where the
		// parent is the real content container.
		let best = top;
		for (let i = 1; i < candidates.length; i++) {
			const child = candidates[i];
			if (!child) continue;
			const childWords = countWords(child.element.textContent || '');
			if (child.selectorIndex < best.selectorIndex && best.element.contains(child.element) && childWords > 50) {
				// Count how many candidates share this selector index inside
				// the top element. Use top (not best) as the stable reference
				// so the check isn't affected by earlier iterations.
				let siblingsAtIndex = 0;
				for (const c of candidates) {
					if (c.selectorIndex === child.selectorIndex && top.element.contains(c.element)) {
						if (++siblingsAtIndex > 1) break;
					}
				}
				if (siblingsAtIndex > 1) {
					// Multiple articles/cards inside the parent — it's a listing page
					continue;
				}
				best = child;
			}
		}
		if (best !== top) {
			return best.element;
		}

		return top.element;
	}

	private findTableBasedContent(doc: Document): Element | null {
		// First check if this looks like an old-style table-based layout
		const tables = Array.from(doc.getElementsByTagName('table'));
		const hasTableLayout = tables.some(table => {
			const width = parseInt(table.getAttribute('width') || '0');
			const style = this.getComputedStyle(table);
			const tableClass = getClassName(table).toLowerCase();
			return width > 400 ||
				(style?.width?.includes('px') && parseInt(style.width) > 400) ||
				table.getAttribute('align') === 'center' ||
				tableClass.includes('content') ||
				tableClass.includes('article') ||
				// Multi-column layout: a row with 2+ cells where at least one has an explicit width
				Array.from(table.getElementsByTagName('tr')).some(row => {
					const cells = Array.from(row.children).filter(c => c.tagName === 'TD');
					return cells.length >= 2 && cells.some(c => c.getAttribute('width'));
				});
		});

		if (!hasTableLayout) {
			return null; // Don't try table-based extraction for modern layouts
		}

		const cells = Array.from(doc.getElementsByTagName('td'));
		const bestCell = ContentScorer.findBestElement(cells);
		if (!bestCell) return null;

		// If there's more text outside the best cell than inside it,
		// tables are peripheral (TOC, intro boxes, data tables) — not the
		// main content container. Fall back to body.
		const bestCellWords = countWords(bestCell.textContent || '');
		const bodyWords = countWords((doc.body || doc.documentElement).textContent || '');
		if (bestCellWords * 2 < bodyWords) {
			return null;
		}

		return bestCell;
	}

	private findContentByScoring(doc: Document): Element | null {
		const candidates: ContentScore[] = [];

		doc.querySelectorAll(BLOCK_ELEMENTS_SELECTOR).forEach((element: Element) => {
			const score = ContentScorer.scoreElement(element);
			if (score > 0) {
				candidates.push({ score, element });
			}
		});

		if (candidates.length === 0) return null;
		return candidates.sort((a, b) => b.score - a.score)[0]?.element || null;
	}

	private getElementSelector(element: Element): string {
		const parts: string[] = [];
		let current: Element | null = element;

		while (current && current !== this.doc.documentElement) {
			let selector = current.tagName.toLowerCase();
			if (current.id) {
				selector += '#' + current.id;
			} else if (getClassName(current)) {
				const safe = getClassName(current).trim().split(/\s+/)
					.filter(cls => !UNSAFE_CSS_CLASS_RE.test(cls));
				if (safe.length) {
					selector += '.' + safe.join('.');
				}
			}
			parts.unshift(selector);
			current = current.parentElement;
		}

		return parts.join(' > ');
	}

	private getComputedStyle(element: Element): CSSStyleDeclaration | null {
		return getComputedStyle(element);
	}

	// Move footnote sections that live outside the main content element into it.
	private adoptExternalFootnotes(mainContent: Element, root: Document | Element): void {
		const body = root.nodeType === 9 ? (root as Document).body : root;
		if (!body || mainContent === body) return;

		body.querySelectorAll('div, section, aside').forEach((el: Element) => {
			const className = getClassName(el);
			const id = el.id || '';
			if (!/footnote/i.test(className) && !/footnote/i.test(id)) return;

			if (mainContent.contains(el) || el.contains(mainContent)) return;

			const heading = el.querySelector('h1, h2, h3, h4, h5, h6');
			if (!heading || !FOOTNOTE_SECTION_RE.test(heading.textContent?.trim() || '')) return;

			mainContent.appendChild(el);
		});
	}

	/**
	 * Resolve relative URLs to absolute within a DOM element
	 */
	private resolveRelativeUrls(element: Element): void {
		const docUrl = this.options.url || this.doc.URL;
		if (!docUrl) return;

		// Respect <base href> for relative URL resolution, matching browser behavior
		let baseUrl = docUrl;
		const baseEl = this.doc.querySelector('base[href]');
		if (baseEl) {
			const baseHref = baseEl.getAttribute('href');
			if (baseHref) {
				try {
					baseUrl = new URL(baseHref, docUrl).href;
				} catch {
					// Invalid base href, fall back to document URL
				}
			}
		}

		const resolve = (url: string): string => {
			// Some pages ship escaped quoted hrefs like \"mailto:...\" in server templates.
			// Normalize these before URL resolution.
			const normalized = url
				.trim()
				.replace(/^\\?["']+/, '')
				.replace(/\\?["']+$/, '');
			// Fragment-only hrefs reference anchors within the same document — keep them relative.
			if (normalized.startsWith('#')) return normalized;
			try {
				return new URL(normalized, baseUrl).href;
			} catch {
				return normalized || url;
			}
		};

		element.querySelectorAll('[href]').forEach(el => {
			const href = el.getAttribute('href');
			if (href) el.setAttribute('href', resolve(href));
		});

		element.querySelectorAll('[src]').forEach(el => {
			const src = el.getAttribute('src');
			if (src) el.setAttribute('src', resolve(src));
		});

		element.querySelectorAll('[srcset]').forEach(el => {
			const srcset = el.getAttribute('srcset');
			if (srcset) {
				// Parse srcset using width/density descriptors as delimiters,
				// not commas — URLs may contain commas (e.g. CDN transform params)
				const entryPattern = /(.+?)\s+(\d+(?:\.\d+)?[wx])/g;
				const entries: string[] = [];
				let match;
				let lastIdx = 0;

				while ((match = entryPattern.exec(srcset)) !== null) {
					const rawUrl = match[1];
					const descriptor = match[2];
					if (!rawUrl || !descriptor) continue;
					let url = rawUrl.trim();
					if (lastIdx > 0) {
						url = url.replace(/^,\s*/, '');
					}
					lastIdx = entryPattern.lastIndex;
					entries.push(`${resolve(url)} ${descriptor}`);
				}

				if (entries.length > 0) {
					el.setAttribute('srcset', entries.join(', '));
				} else {
					// Fallback: simple comma split for srcsets without descriptors
					const resolved = srcset.split(',').map(entry => {
						const parts = entry.trim().split(/\s+/);
						if (parts[0]) parts[0] = resolve(parts[0]);
						return parts.join(' ');
					}).join(', ');
					el.setAttribute('srcset', resolved);
				}
			}
		});

		element.querySelectorAll('[poster]').forEach(el => {
			const poster = el.getAttribute('poster');
			if (poster) el.setAttribute('poster', resolve(poster));
		});
	}

	/**
	 * Resolve relative URLs in an HTML string
	 */
	private resolveContentUrls(html: string): string {
		const baseUrl = this.options.url || this.doc.URL;
		if (!baseUrl) return html;

		const container = this.doc.createElement('div');
		container.appendChild(parseHTML(this.doc, html));
		this.resolveRelativeUrls(container);
		return serializeHTML(container);
	}

	private _extractSchemaOrgData(doc: Document): unknown[] {
		const schemaScripts = doc.querySelectorAll('script[type="application/ld+json"]');
		const rawSchemaItems: unknown[] = [];

		schemaScripts.forEach(script => {
			let jsonContent = script.textContent || '';
			
			try {
				jsonContent = jsonContent
					.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
					.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
					.replace(/^\s*(\*\/|\/\*)\s*|\s*(\*\/|\/\*)\s*$/g, '')
					.trim();
					
				const jsonData: unknown = JSON.parse(jsonContent);

				if (isRecord(jsonData) && Array.isArray(jsonData['@graph'])) {
					rawSchemaItems.push(...jsonData['@graph']);
				} else {
					rawSchemaItems.push(jsonData);
				}
			} catch (error) {
				console.error('Defuddle: Error parsing schema.org data:', error);
				if (this.debug) {
					console.error('Defuddle: Problematic JSON content:', jsonContent);
				}
			}
		});

		const decodeStringsInObject = (item: unknown): unknown => {
			if (typeof item === 'string') {
				return this._decodeHTMLEntities(item);
			} else if (Array.isArray(item)) {
				return item.map(decodeStringsInObject);
			} else if (isRecord(item)) {
				const newItem: Record<string, unknown> = {};
				for (const key in item) {
					if (Object.prototype.hasOwnProperty.call(item, key)) {
						newItem[key] = decodeStringsInObject(item[key]);
					}
				}
				return newItem;
			}
			return item;
		};

		return rawSchemaItems.map(decodeStringsInObject);
	}

	private _collectMetaTags(): MetaTagItem[] {
		const pageMetaTags: MetaTagItem[] = [];
		this.doc.querySelectorAll('meta').forEach(meta => {
			const name = meta.getAttribute('name');
			const property = meta.getAttribute('property');
			let content = meta.getAttribute('content');
			if (content) {
				pageMetaTags.push({ name, property, content: this._decodeHTMLEntities(content) });
			}
		});
		return pageMetaTags;
	}

	private _decodeHTMLEntities(text: string): string {
		return decodeHTMLEntities(this.doc, text);
	}

	/**
	 * Build a DefuddleResponse from an extractor result with metadata
	 */
	private buildExtractorResponse(
		extracted: { contentHtml: string; variables?: { [key: string]: string } },
		metadata: ReturnType<typeof MetadataExtractor.extract>,
		startTime: number,
		extractor: BaseExtractor,
		pageMetaTags: MetaTagItem[]
	): DefuddleResponse {
		const contentHtml = this._sanitizeExtractorHtml(extracted.contentHtml);
		const variables = this.getExtractorVariables(extracted.variables);
		return {
			content: contentHtml,
			title: extracted.variables?.title || metadata.title,
			description: extracted.variables?.description || metadata.description,
			domain: metadata.domain,
			favicon: metadata.favicon,
			image: metadata.image,
			language: extracted.variables?.language || metadata.language,
			published: extracted.variables?.published || metadata.published,
			author: extracted.variables?.author || metadata.author,
			site: extracted.variables?.site || metadata.site,
			schemaOrgData: metadata.schemaOrgData,
			wordCount: this.countHtmlWords(contentHtml),
			parseTime: Math.round(Date.now() - startTime),
			extractorType: extractor.constructor.name.replace('Extractor', '').toLowerCase(),
			metaTags: pageMetaTags,
			...(variables ? { variables } : {}),
		};
	}

	/**
	 * Sanitize and finalize HTML produced by site extractors.
	 *
	 * Extractors build their output from template-literal strings, so unlike the
	 * main pipeline their output never passes through the DOM-based attribute
	 * sanitizer. Attacker-controlled attribute values (e.g. an image `alt` or
	 * `src` read straight off the page) could otherwise close an attribute and
	 * inject an event handler or a `javascript:` URL. Parsing the output into a
	 * DOM and running the same `_stripUnsafeElements` pass used elsewhere
	 * neutralizes any such injection regardless of which extractor produced it.
	 *
	 * Relative-URL resolution runs on the same parsed DOM so extractor output is
	 * parsed and serialized only once (resolveRelativeUrls no-ops without a URL).
	 *
	 * Extractors lift message and comment bodies straight out of the page, so the
	 * result also needs the cleanup the main pipeline gets from standardizeContent
	 * (attribute stripping and empty-spacer removal). standardizeExtractorOutput
	 * applies the subset of those steps that fits already-built markup.
	 *
	 * It runs after the passes above so they still see `href`/`src`/`srcdoc` intact,
	 * and after resolveRelativeUrls so no element is dropped before its URLs are
	 * rewritten.
	 */
	private _sanitizeExtractorHtml(html: string): string {
		if (!html) return html;
		const container = this.doc.createElement('div');
		container.appendChild(parseHTML(this.doc, html));
		this._stripUnsafeElements(container);
		this.resolveRelativeUrls(container);
		standardizeExtractorOutput(container, this.debug);
		return serializeHTML(container);
	}

	/**
	 * Merge extractor-owned metadata into a pipeline result produced on the
	 * selector/fallback stage path (RFC-2201 Story C). This is the merge the
	 * historical recursive parseInternal wrapper applied to its inner result:
	 * extractor variables win over page metadata, custom (non-standard)
	 * variables ride along, and the extractor type is stamped for provenance.
	 */
	private withExtractorStageMetadata(result: DefuddleResponse, stage: ExtractorStageMerge): DefuddleResponse {
		const variables = this.getExtractorVariables(stage.variables);
		return {
			...result,
			title: stage.variables?.title || result.title,
			description: stage.variables?.description || result.description,
			author: stage.variables?.author || result.author,
			published: stage.variables?.published || result.published,
			site: stage.variables?.site || result.site,
			language: stage.variables?.language || result.language,
			extractorType: stage.extractorType,
			...(variables ? { variables } : {}),
		};
	}

	/**
	 * Filter extractor variables to only include custom ones
	 * (exclude standard fields that are already mapped to top-level properties)
	 */
	private getExtractorVariables(variables?: { [key: string]: string }): { [key: string]: string } | undefined {
		if (!variables) return undefined;
		const custom: { [key: string]: string } = {};
		let hasCustom = false;
		for (const [key, value] of Object.entries(variables)) {
			if (!STANDARD_VARIABLE_KEYS.has(key)) {
				custom[key] = value;
				hasCustom = true;
			}
		}
		return hasCustom ? custom : undefined;
	}

}
