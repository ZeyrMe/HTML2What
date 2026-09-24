/**
 * Extraction session (RFC-2401 Story B/C).
 *
 * This class is the verbatim relocation of the private engine machinery that
 * used to live inside the `Defuddle` class (src/defuddle.ts): processing
 * context caches (schema.org, metadata, mobile styles, small images), the
 * entry preparation (ownership clone + shadow-DOM/streaming-SSR passes), the
 * per-attempt execution body, the five-stage adapter host helpers, and the
 * async source-extractor runners.
 *
 * Ownership since Story B: the application extraction use case
 * (src/application/extract.ts) drives this session and owns all retry /
 * fallback sequencing through `AttemptPolicy`; the `Defuddle` facade only
 * builds an ExtractionRequest and translates the result. The session itself
 * makes no retry decisions. The historical retry chain and its aliases were
 * deleted by the RFC-2401 Story C legacy retirement; the use case is the only
 * entry.
 */

import { MetadataExtractor } from '../metadata';
import { DefuddleMetadata, DefuddleOptions, DefuddleResponse, MetaTagItem } from '../types';
import { isCanonicalStageExport, type CanonicalStageExport } from './contracts/canonical-extraction';
import { buildEmptyDocumentCanonicalExport, buildErrorCanonicalExport } from './canonical-attempt-fallbacks';
import {
	projectCanonicalStageToLegacy,
	projectLegacyResponseToCanonicalStage,
	type LegacyProjectionContext,
} from './canonical-projection';
import {
	runAsyncExtractor,
	runPreferredAsyncExtractor,
	runSyncExtractor,
	type SourceExtractorOptions,
	type ExtractorRunner
} from '../sources/extractor-runtime';
import {
	MOBILE_WIDTH,
	BLOCK_ELEMENTS_SELECTOR,
	HIDDEN_EXACT_SKIP_SELECTOR,
	ENTRY_POINT_ELEMENTS
} from '../constants';
import { standardizeExtractorOutput } from '../standardize';
import { FOOTNOTE_SECTION_RE } from '../elements/footnotes';
import { normalizeMediaSrc, getLargestImageSrc } from '../stages/normalize/media-resources';
import { ContentScorer, ContentScore } from '../removals/scoring';
import { findSmallImages } from '../removals/small-images';
import { countWords, getComputedStyle } from '../utils';
import { parseHTML, serializeHTML, decodeHTMLEntities, isDangerousUrl, getClassName } from '../utils/dom';
import { isRecord } from '../utils/unknown';
import { createRemovalDiagnosticsSink } from '../diagnostics/removal-sink';
import { createProcessingContext, type ProcessingContext } from '../core/input/create-context';
import { runOrchestrator } from '../core/pipeline/orchestrator';
import type { CoverImageUpgradeBridge } from '../stages/canonical-input';
import {
	createStagePorts,
	type ExtractorMetadataMerge,
	type PipelineAttemptInput
} from '../stages/ports';
import { prepareDocument } from '../core/input/prepare/runner';
import { createShadowDomPass } from '../core/input/prepare/shadow-dom';
import { createStreamingSsrPass } from '../core/input/prepare/streaming-ssr';
import { cloneDocument } from '../dom/clone-document';
import { DefuddleCloneError, DefuddleInputError } from './errors';

interface StyleChange {
	selector: string;
	styles: string;
}

/** Keys from extractor variables that map to top-level DefuddleResponse fields */
const STANDARD_VARIABLE_KEYS = new Set(['title', 'author', 'published', 'site', 'description', 'image', 'language']);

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

/** Callers may pass an empty URL meaning "unspecified"; the context treats it as absent. */
function normalizeExplicitUrl(url: string | undefined): string | undefined {
	return typeof url === 'string' && url !== '' ? url : undefined;
}

export class ExtractionSession {
	// this.doc is the engine-owned working document (RFC-2102 Story B):
	// begin() replaces the caller's document with a clone before the first
	// mutation, and is briefly reassigned to a sanitized clone during the
	// schema.org fallback so re-extraction runs against stripped content.
	// Public read access satisfies the stage-adapter host contract
	// (src/stages/ports.ts); only the engine writes it.
	doc: Document;
	// Caller-owned, read-only input document. Kept for reads that need the
	// live document's window (styleSheets, computed layout, shadow roots);
	// nothing may ever write to it.
	readonly sourceDoc: Document;
	readonly options: DefuddleOptions;
	readonly context: ProcessingContext;
	debug: boolean;
	private _schemaOrgData: unknown;
	private _schemaOrgExtracted = false;
	private _metaTags: MetaTagItem[] | undefined;
	private _metadata: DefuddleMetadata | undefined;
	private _mobileStyles: StyleChange[] | undefined;
	private _smallImages: Set<string> | undefined;
	// RFC-2102 Story C: duration (ms) of the entry ownership clone performed
	// in begin() (source → working document). Folded into the `cloneDocument`
	// profile entry in runAttempt so the reported clone time covers the
	// total cloning cost of a parse. Re-measured on every begin() call.
	private _entryCloneMs = 0;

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
	 * Entry preparation (historically the prelude of `Defuddle.parse()`):
	 * take ownership of a working document before any mutation, run the
	 * shadow-DOM/streaming-SSR preparation passes, and normalize non-standard
	 * attribute casing. The caller's document is read-only from here on;
	 * clone failures throw a structured error and never fall back to mutating
	 * the source. Retry/fallback sequencing is owned by the application use
	 * case, not by this method.
	 */
	begin(): void {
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
		}
	}

	/**
	 * Lazily extract and cache schema.org data. Must be called before
	 * begin()-derived attempts strip script tags from the working document.
	 */
	getSchemaOrgData(): unknown {
		if (!this._schemaOrgExtracted) {
			this._schemaOrgData = this._extractSchemaOrgData(this.doc);
			this._schemaOrgExtracted = true;
		}
		return this._schemaOrgData;
	}

	/**
	 * Run one extraction attempt with the given options override.
	 * One attempt = extractor routing, an
	 * independent working clone, and the five-stage orchestrated pipeline.
	 * No retry decisions are made here.
	 */
	runAttempt(overrideOptions: Partial<DefuddleOptions> = {}): DefuddleResponse {
		const result = this.runAttemptInternal(overrideOptions, true);
		if (isCanonicalStageExport(result)) {
			return this.projectCanonicalStage(result);
		}
		return result;
	}

	/** Run one attempt with a canonical stage result at the orchestrator boundary. */
	runAttemptCanonical(overrideOptions: Partial<DefuddleOptions> = {}): CanonicalStageExport {
		const result = this.runAttemptInternal(overrideOptions, false);
		// RFC-6201 Story C: every non-legacy attempt branch now builds the
		// CanonicalStageExport directly, so the legacy projection is no longer
		// reachable from this path. Fail closed if that invariant regresses.
		if (!isCanonicalStageExport(result)) {
			throw new Error('runAttemptCanonical: attempt returned a non-canonical result');
		}
		return result;
	}

	/** Project one canonical attempt only at the retained legacy facade boundary. */
	projectCanonicalStage(stage: CanonicalStageExport): DefuddleResponse {
		return projectCanonicalStageToLegacy(stage, this.getLegacyProjectionContext());
	}

	private runAttemptInternal(
		overrideOptions: Partial<DefuddleOptions>,
		projectLegacy: boolean,
	): DefuddleResponse | CanonicalStageExport {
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

		// RFC-6201 Story C: the empty-document guard builds the canonical result
		// directly for the canonical attempt path; only the retained legacy facade
		// branch still assembles a DefuddleResponse here.
		if (!this.doc.documentElement) {
			if (!projectLegacy) {
				return buildEmptyDocumentCanonicalExport(Date.now() - startTime);
			}
			const url = this.options.url || '';
			const emptyResult: DefuddleResponse = {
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
			return emptyResult;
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
		// path. Set once the source adapter classifies an extractor's
		// output; merged into whatever this invocation returns (main result,
		// fallback body, or error result) exactly like the historical
		// recursive-call wrapper did.
		let extractorStage: ExtractorMetadataMerge | undefined;

		// RFC-4404 Story C: engine-internal media resource bridge. The recover
		// stage collects the recovered primary resources; the normalize-stage
		// dedup module folds them into the frozen RFC-3102 resource registry.
		// Migration-only wiring — not part of the public API.
		const mediaResourceBridge: { inputs: readonly import('../profile/resources').ResourceInput[] } = { inputs: [] };

		try {
			// Use site-specific extractor first, if there is one
			const url = options.url || this.doc.URL;
			const extractorOpts: SourceExtractorOptions = {
				includeReplies: options.includeReplies as SourceExtractorOptions['includeReplies'],
				language: options.language,
				fetch: options.fetch,
			};
			const extractorRun = runSyncExtractor(this.doc, url, schemaOrgData, extractorOpts);
			if (extractorRun.kind === 'selector-adapt-error') {
				// RFC-2201 Story C: a structurally invalid selector throws inside
				// the source adaptation; historically the recursive pipeline attempt
				// caught that failure and still merged extractor
				// variables/extractorType onto its error result, so the merge is
				// armed before the original error is rethrown into the catch below.
				extractorStage = {
					variables: extractorRun.variables,
					extractorType: extractorRun.extractorId
				};
				throw extractorRun.error;
			}
			if (extractorRun.kind === 'stage') {
				const stageInput = extractorRun.stage;
				// RFC-2201 Story C: arm the selector-path metadata merge for any
				// non-html stage (the extractor supplied a contentSelector); the
				// html path never arms it and returns below untouched.
				if (stageInput.kind !== 'html') {
					extractorStage = {
						variables: extractorRun.variables,
						extractorType: extractorRun.extractorId
					};
				}
				// The html stage keeps the direct source response path; selector
				// and fallback stages stay in this invocation and flow through the
				// shared cleanup pipeline below — no recursive re-entry, and the
				// top-level retry strategy (now the application use case) is
				// untouched.
				if (stageInput.kind === 'html') {
					const canonical = this.buildSourceExtractorCanonical(
						stageInput.contentHtml,
						extractorRun.variables,
						extractorRun.extractorId,
						metadata,
						startTime,
					);
					return projectLegacy ? this.projectCanonicalStage(canonical) : canonical;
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
			// timed in begin() (RFC-2102 Story C) so `cloneDocument` reports the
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
			// on the working document at begin() (prepareDocument); the
			// per-attempt clone inherits those results, so per-retry preparation
			// is skipped to avoid repeating it on every attempt.

			// Apply mobile styles to clone
			profileStep('applyMobileStyles', () => this.applyMobileStyles(clone, mobileStyles));

			// RFC-2202 Story B / RFC-2401 Story B: from here on, the five extraction
			// steps (find/recover/filter/normalize/export) are
			// sequenced by the pure core orchestrator through the stage adapters
			// in src/stages/ports.ts. The adapters wrap each step exactly
			// as it ran inline — same order, same profileStep keys, same debug
			// removals, same fallback paths — so the public output is unchanged;
			// only the sequencing is owned by the core orchestrator.
			// RFC-6201 Story C: the stages consume a canonical, closed-set metadata
			// view; the legacy `DefuddleMetadata` object stays at the facade/projection
			// boundary. Cover-image upgrades are threaded through the mutable bridge
			// and written back to the cached legacy metadata below, preserving the
			// historical in-place upgrade (including across retries).
			const coverImage: CoverImageUpgradeBridge = { current: metadata.image };
			const input: PipelineAttemptInput = {
				clone,
				options,
				metadata: {
					title: metadata.title,
					description: metadata.description,
					author: metadata.author,
					published: metadata.published,
					site: metadata.site,
					language: metadata.language,
					image: metadata.image
				},
				schemaOrgData,
				smallImages,
				removalSink,
				profileStep,
				profile,
				doProfile,
				startTime,
				coverImage,
				extractorStage,
				mediaResourceBridge
			};
			const orchestrated = runOrchestrator(input, createStagePorts(this, input));
			metadata.image = coverImage.current;
			return projectLegacy
				? projectCanonicalStageToLegacy(orchestrated.output.payload.value, { metadata, pageMetaTags })
				: orchestrated.output.payload.value;
		} catch (error) {
			console.error('Defuddle', 'Error processing document:', error);
			const errorContent = this._serializeFallbackBody();
			const endTime = Date.now();
			if (projectLegacy) {
				const errorResult: DefuddleResponse = {
					content: errorContent,
					...metadata,
					wordCount: this.countHtmlWords(errorContent),
					parseTime: Math.round(endTime - startTime),
					metaTags: pageMetaTags
				};
				return extractorStage ? this.withExtractorStageMetadata(errorResult, extractorStage) : errorResult;
			}
			// RFC-6201 Story C: the canonical error branch builds a canonical
			// export directly instead of assembling a legacy response and
			// projecting it back through the legacy projection.
			const canonicalError = buildErrorCanonicalExport(
				errorContent,
				{
					title: metadata.title,
					description: metadata.description,
					author: metadata.author,
					published: metadata.published,
					site: metadata.site,
					language: metadata.language,
				},
				this.countHtmlWords(errorContent),
				Math.round(endTime - startTime),
			);
			return extractorStage
				? this.withExtractorStageCanonical(canonicalError, extractorStage)
				: canonicalError;
		}
	}

	private getLegacyProjectionContext(): LegacyProjectionContext {
		const url = this.options.url || this.doc.URL || '';
		const metadata: DefuddleMetadata = this._metadata ?? {
			title: '',
			description: '',
			domain: url ? new URL(url).hostname : '',
			favicon: '',
			image: '',
			language: '',
			parseTime: 0,
			published: '',
			author: '',
			site: '',
			schemaOrgData: null,
			wordCount: 0,
		};
		return { metadata, pageMetaTags: this._metaTags ?? [] };
	}

	/**
	 * Schema.org special fallback (historically the schema retry block of
	 * `Defuddle.parse()`): search the schema text on a sanitized clone of the
	 * working document; if an element matches, re-run a full attempt with its
	 * selector; otherwise use the sanitized schema text directly as content.
	 * The original working document is restored afterwards.
	 */
	applySchemaOrgFallback(schemaText: string, incumbent: DefuddleResponse): DefuddleResponse {
		return this.projectCanonicalStage(
			this.applySchemaOrgFallbackCanonical(schemaText, projectLegacyResponseToCanonicalStage(incumbent)),
		);
	}

	/** Apply the schema fallback without reconstructing a legacy response. */
	applySchemaOrgFallbackCanonical(schemaText: string, incumbent: CanonicalStageExport): CanonicalStageExport {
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
				return this.runAttemptCanonical({ contentSelector: selector });
			} else {
				this._log('Using schema.org text as content (DOM element not found)');
				const safeSchemaHtml = this._sanitizeExtractorHtml(schemaText);
				return {
					...incumbent,
					contentHtml: safeSchemaHtml,
					observability: {
						...incumbent.observability,
						wordCount: this.countHtmlWords(safeSchemaHtml),
					},
				};
			}
		} finally {
			this.doc = liveDoc;
		}
	}

	/**
	 * Fetch only async variables (e.g. transcript) without re-parsing.
	 * Safe to call after an extraction — uses cached schema.org data since
	 * the pipeline strips script tags from the working document.
	 */
	async fetchAsyncVariables(): Promise<{ [key: string]: string } | null> {
		if (this.options.useAsync === false) return null;

		try {
			const url = this.options.url || this.doc.URL;
			const schemaOrgData = this.getSchemaOrgData();
			const extractorOpts: SourceExtractorOptions = { includeReplies: this.options.includeReplies ?? 'extractors', language: this.options.language, fetch: this.options.fetch };
			const execution = await runPreferredAsyncExtractor(this.doc, url, schemaOrgData, extractorOpts);

			if (execution) {
				return this.getExtractorVariables(execution.variables) || null;
			}
		} catch (error) {
			console.error('Defuddle', 'Error fetching async variables:', error);
		}

		return null;
	}

	async tryAsyncSourceExtractor(
		runner: ExtractorRunner
	): Promise<DefuddleResponse | null> {
		try {
			const url = this.options.url || this.doc.URL;
			const schemaOrgData = this.getSchemaOrgData();
			const extractorOpts: SourceExtractorOptions = { includeReplies: this.options.includeReplies ?? 'extractors', language: this.options.language, fetch: this.options.fetch };
			const startTime = Date.now();
			const execution = await runner(this.doc, url, schemaOrgData, extractorOpts);

			if (execution) {
				const pageMetaTags = this._collectMetaTags();
				const metadata = MetadataExtractor.extract(this.doc, schemaOrgData, pageMetaTags, url);
				return this.buildSourceExtractorResponse(
					execution.contentHtml,
					execution.variables,
					execution.extractorId,
					metadata,
					startTime,
					pageMetaTags
				);
			}
		} catch (error) {
			console.error('Defuddle', 'Error in async extraction:', error);
		}

		return null;
	}

	/**
	 * Canonical async extractor path used by the hard-fork boundary. This keeps
	 * extractor HTML and metadata out of the legacy response assembly; the
	 * retained `tryAsyncSourceExtractor` method remains for the legacy facade's
	 * sync/async compatibility path until Story B is complete.
	 */
	async tryAsyncSourceExtractorCanonical(
		runner: ExtractorRunner
	): Promise<CanonicalStageExport | null> {
		try {
			const url = this.options.url || this.doc.URL;
			const schemaOrgData = this.getSchemaOrgData();
			const extractorOpts: SourceExtractorOptions = {
				includeReplies: this.options.includeReplies ?? 'extractors',
				language: this.options.language,
				fetch: this.options.fetch,
			};
			const startTime = Date.now();
			const execution = await runner(this.doc, url, schemaOrgData, extractorOpts);
			if (!execution) return null;

			const pageMetaTags = this._collectMetaTags();
			const metadata = MetadataExtractor.extract(this.doc, schemaOrgData, pageMetaTags, url);
			const contentHtml = this._sanitizeExtractorHtml(execution.contentHtml);
			const variables = this.getExtractorVariables(execution.variables);
			return {
				contentHtml,
				metadata: {
					title: execution.variables?.title || metadata.title,
					description: execution.variables?.description || metadata.description,
					author: execution.variables?.author || metadata.author,
					published: execution.variables?.published || metadata.published,
					site: execution.variables?.site || metadata.site,
					language: execution.variables?.language || metadata.language,
				},
				extractorType: execution.extractorId,
				...(variables ? { variables } : {}),
				observability: {
					wordCount: this.countHtmlWords(contentHtml),
					parseMs: Math.round(Date.now() - startTime),
				},
			};
		} catch (error) {
			console.error('Defuddle', 'Error in canonical async extraction:', error);
			return null;
		}
	}

	// ---------------------------------------------------------------------------
	// Host helpers for the five stage adapters (src/stages/ports.ts).
	// Bodies are verbatim relocations of the historical Defuddle private
	// methods; the adapters call them exactly where the inline steps did.
	// ---------------------------------------------------------------------------

	/**
	 * Extract text content from schema.org data (e.g. SocialMediaPosting, Article)
	 */
	_getSchemaText(schemaOrgData: unknown, depth: number = 0): string {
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
	_serializeFallbackBody(): string {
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
	_stripUnsafeElements(body: HTMLElement | null): boolean {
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
	 * Remove the cover/hero image from content when it matches the page's
	 * metadata image (og:image). The image is already captured as result.image;
	 * keeping it inline duplicates information.
	 * Only removes when the image is not inside a figure with a caption
	 * (captioned figures are intentional content references).
	 * Returns the highest-resolution URL from the image's srcset (if available)
	 * so callers can upgrade the metadata image.
	 */
	_removeCoverImage(body: Element, metadataImage: string): string | undefined {
		if (!metadataImage) return;

		const metaNorm = normalizeMediaSrc(metadataImage);

		for (const img of body.querySelectorAll('img')) {
			const src = img.getAttribute('src') || '';
			if (!src || src.startsWith('data:')) continue;
			if (normalizeMediaSrc(src) !== metaNorm) continue;

			const bestUrl = getLargestImageSrc(img);

			// Don't remove if inside a figure with a caption (intentional content use)
			const figure = img.closest('figure');
			if (figure && figure.querySelector('figcaption')) return bestUrl;

			img.remove();
			return bestUrl;
		}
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

	/**
	 * Find the smallest DOM element whose text contains the search phrase
	 * and whose word count is at least 80% of the expected count.
	 */
	_findElementBySchemaText(root: Element, schemaText: string): Element | null {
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

	findLargestHiddenContentSelector(): string | undefined {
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

	findMainContent(doc: Document): Element | null {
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

	getElementSelector(element: Element): string {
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
	adoptExternalFootnotes(mainContent: Element, root: Document | Element): void {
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
	 * Effective base URL for the media recover stage: the document
	 * `<base href>` resolved against the effective page URL, falling back to
	 * the page URL — identical policy to `resolveRelativeUrls`.
	 */
	mediaRecoverBaseUrl(): string | null {
		const docUrl = this.context.source.url;
		if (!docUrl) return null;
		const baseEl = this.doc.querySelector('base[href]');
		const baseHref = baseEl?.getAttribute('href');
		if (!baseHref) return docUrl;
		try {
			return new URL(baseHref, docUrl).href;
		} catch {
			return docUrl;
		}
	}

	/**
	 * Resolve relative URLs to absolute within a DOM element
	 */
	resolveRelativeUrls(element: Element): void {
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
	 * Build the no-content fallback as a canonical stage payload. The legacy
	 * response is projected only after the orchestrator returns, so stage ports
	 * never need to know the old response shape.
	 */
	buildBodyFallbackCanonical(input: PipelineAttemptInput): CanonicalStageExport {
		const fallbackContent = this._serializeFallbackBody();
		const result: CanonicalStageExport = {
			contentHtml: fallbackContent,
			metadata: {
				title: input.metadata.title,
				description: input.metadata.description,
				author: input.metadata.author,
				published: input.metadata.published,
				site: input.metadata.site,
				language: input.metadata.language,
			},
			observability: {
				wordCount: this.countHtmlWords(fallbackContent),
				parseMs: Math.round(Date.now() - input.startTime),
			},
		};
		return input.extractorStage
			? this.withExtractorStageCanonical(result, input.extractorStage)
			: result;
	}

	/** Merge extractor-owned metadata into a canonical stage payload. */
	withExtractorStageCanonical(result: CanonicalStageExport, stage: ExtractorMetadataMerge): CanonicalStageExport {
		const variables = this.getExtractorVariables(stage.variables);
		return {
			...result,
			metadata: {
				...result.metadata,
				title: stage.variables?.title || result.metadata.title,
				description: stage.variables?.description || result.metadata.description,
				author: stage.variables?.author || result.metadata.author,
				published: stage.variables?.published || result.metadata.published,
				site: stage.variables?.site || result.metadata.site,
				language: stage.variables?.language || result.metadata.language,
			},
			extractorType: stage.extractorType,
			...(variables ? { variables } : {}),
		};
	}

	countHtmlWords(content: string): number {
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

	_log(...args: unknown[]): void {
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

	/**
	 * Build a DefuddleResponse from a source extractor execution (either the
	 * sync html stage or an async execution) with metadata
	 */
	private buildSourceExtractorResponse(
		contentHtml: string,
		variables: { [key: string]: string } | undefined,
		extractorId: string,
		metadata: ReturnType<typeof MetadataExtractor.extract>,
		startTime: number,
		pageMetaTags: MetaTagItem[]
	): DefuddleResponse {
		return projectCanonicalStageToLegacy(
			this.buildSourceExtractorCanonical(contentHtml, variables, extractorId, metadata, startTime),
			{ metadata, pageMetaTags },
		);
	}

	/** Build extractor output directly in the canonical stage contract. */
	private buildSourceExtractorCanonical(
		contentHtml: string,
		variables: { [key: string]: string } | undefined,
		extractorId: string,
		metadata: ReturnType<typeof MetadataExtractor.extract>,
		startTime: number,
	): CanonicalStageExport {
		const sanitizedContentHtml = this._sanitizeExtractorHtml(contentHtml);
		const customVariables = this.getExtractorVariables(variables);
		return {
			contentHtml: sanitizedContentHtml,
			metadata: {
				title: variables?.title || metadata.title,
				description: variables?.description || metadata.description,
				author: variables?.author || metadata.author,
				published: variables?.published || metadata.published,
				site: variables?.site || metadata.site,
				language: variables?.language || metadata.language,
			},
			extractorType: extractorId,
			...(customVariables ? { variables: customVariables } : {}),
			observability: {
				wordCount: this.countHtmlWords(sanitizedContentHtml),
				parseMs: Math.round(Date.now() - startTime),
			},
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
	 * historical recursive attempt wrapper applied to its inner result:
	 * extractor variables win over page metadata, custom (non-standard)
	 * variables ride along, and the extractor type is stamped for provenance.
	 */
	withExtractorStageMetadata(result: DefuddleResponse, stage: ExtractorMetadataMerge): DefuddleResponse {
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
