/**
 * Extraction session (RFC-2401 Story B/C).
 *
 * This class is the verbatim relocation of the private engine machinery that
 * used to live inside the `Defuddle` class (module deleted by RFC-6201
 * Story D batch 3): processing
 * context caches (schema.org, metadata, mobile styles, small images), the
 * entry preparation (ownership clone + shadow-DOM/streaming-SSR passes), the
 * per-attempt execution body, the five-stage adapter host helpers, and the
 * async source-extractor runners.
 *
 * Ownership since Story B: the application extraction use case
 * (src/application/extract.ts) drives this session and owns all retry /
 * fallback sequencing through `AttemptPolicy`. The session itself
 * makes no retry decisions. The historical retry chain and its aliases were
 * deleted by the RFC-2401 Story C legacy retirement; the use case is the only
 * entry.
 */

import { MetadataExtractor } from '../metadata';
import { DefuddleOptions, MetaTagItem } from '../types';
import { type CanonicalStageExport } from './contracts/canonical-extraction';
import { buildEmptyDocumentCanonicalExport } from './canonical-attempt-fallbacks';
import { type ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	assembleCanonicalAttemptClone,
	assembleCanonicalAttemptInput
} from './canonical-attempt-assembly';
import { resolveCanonicalLiveMeasurements } from './canonical-live-measurements';
import { resolveCanonicalAttemptPrecontext } from './canonical-attempt-precontext';
import { recoverCanonicalAttemptError } from './canonical-error-recovery';
import { executeCanonicalStages } from './canonical-stage-execution';
import { mergeExtractorStageCanonical, type ExtractorStageMerge } from '../stages/canonical-extractor-merge';
import { type SourceExtractorOptions } from '../sources/execution';
import { extractSchemaOrgData } from '../stages/find/schema-org-data';
import { findSmallImages } from '../stages/filter/small-images';
import { decodeHTMLEntities } from '../utils/dom';
import { collectMetaTags } from './meta-tags';
import { createRemovalDiagnosticsSink } from '../diagnostics/removal-sink';
import { routeSyncSourceExtraction } from './sync-source-recovery';
import { createProcessingContext, type ProcessingContext } from '../core/input/create-context';
import { prepareDocument } from '../core/input/prepare/runner';
import { createShadowDomPass } from '../core/input/prepare/shadow-dom';
import { createStreamingSsrPass } from '../core/input/prepare/streaming-ssr';
import { normalizeAttributeCasing } from '../core/input/prepare/attribute-casing';
import {
	evaluateMobileStyles,
	type MobileStyleChange
} from '../core/input/prepare/mobile-styles';
import { removeImages } from '../core/input/prepare/remove-images';
import { cloneDocument } from '../dom/clone-document';
import { DefuddleCloneError, DefuddleInputError } from './errors';

/** Pipeline defaults merged once at the context-creating entry (RFC-2101 Story C). */
const DEFAULT_PARSE_OPTIONS: DefuddleOptions = {
	removeExactSelectors: true,
	removePartialSelectors: true,
	removeHiddenElements: true,
	removeLowScoring: true,
	removeSmallImages: true,
	removeContentPatterns: true,
	includeReplies: 'extractors'
};

/** Callers may pass an empty URL meaning "unspecified"; the context treats it as absent. */
function normalizeExplicitUrl(url: string | undefined): string | undefined {
	return typeof url === 'string' && url !== '' ? url : undefined;
}

export class ExtractionSession {
	// this.doc is the engine-owned working document (RFC-2102 Story B):
	// begin() replaces the caller's document with a clone before the first
	// mutation, and the application schema.org recovery helper
	// (src/application/schema-org-fallback.ts) briefly reassigns it to a
	// sanitized clone during the fallback so re-extraction runs against
	// stripped content.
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
	private _metadata: ExtractionMetadataSnapshot | undefined;
	private _mobileStyles: MobileStyleChange[] | undefined;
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
			normalizeAttributeCasing(this.doc.body);
		}
	}

	/**
	 * Lazily extract and cache schema.org data. Must be called before
	 * begin()-derived attempts strip script tags from the working document.
	 */
	getSchemaOrgData(): unknown {
		if (!this._schemaOrgExtracted) {
			this._schemaOrgData = extractSchemaOrgData({
				doc: this.doc,
				decodeHtmlEntities: (text) => decodeHTMLEntities(this.doc, text),
				debug: this.debug
			});
			this._schemaOrgExtracted = true;
		}
		return this._schemaOrgData;
	}

	/**
	 * Cached meta tags across attempts (RFC-6201 Story B: the cache is now
	 * exposed as an explicit getter for the application async source recovery
	 * host; extraction runs at most once per session).
	 */
	getMetaTags(): MetaTagItem[] {
		this._metaTags ??= collectMetaTags(this.doc);
		return this._metaTags;
	}

	/**
	 * Cached incumbent metadata across attempts (RFC-6201 Story B: the cache
	 * is exposed as an explicit getter for the application async source
	 * recovery host; extraction runs at most once per session).
	 */
	getMetadata(): ExtractionMetadataSnapshot {
		this._metadata ??= MetadataExtractor.extract(
			this.doc,
			this.getSchemaOrgData(),
			this.getMetaTags(),
			this.options.url || this.doc.URL
		);
		return this._metadata;
	}

	/**
	 * Run one extraction attempt with the given options override.
	 * One attempt = extractor routing, an
	 * independent working clone, and the five-stage orchestrated pipeline.
	 * No retry decisions are made here.
	 *
	 * RFC-6201 Story D: the attempt body is canonical-only. Every branch
	 * (empty document, extractor html stage, orchestrated pipeline, error
	 * fallback) builds a `CanonicalStageExport` directly; the retained legacy
	 * `Defuddle` facade projects only at the application boundary
	 * (src/application/extract.ts).
	 */
	runAttemptCanonical(overrideOptions: Partial<DefuddleOptions> = {}): CanonicalStageExport {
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

		if (!this.doc.documentElement) {
			return buildEmptyDocumentCanonicalExport(Date.now() - startTime);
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

		// Extract schema.org data, cache meta tags/metadata across retries, and
		// honor the removeImages option — RFC-6201 Story B: this attempt
		// pre-context preparation moved into the pure application helper
		// (src/application/canonical-attempt-precontext.ts); same order, same
		// cache-hit semantics, extraction still runs on the caller-owned
		// working document through the host. The metadata URL binding uses the
		// merged attempt options, exactly like the historical inline body.
		const { schemaOrgData, metadata } = resolveCanonicalAttemptPrecontext({
			getCachedSchemaOrgData: () => (this._schemaOrgExtracted ? this._schemaOrgData : undefined),
			cacheSchemaOrgData: (data) => {
				this._schemaOrgData = data;
				this._schemaOrgExtracted = true;
			},
			extractSchemaOrgData: () =>
				extractSchemaOrgData({
					doc: this.doc,
					decodeHtmlEntities: (text) => decodeHTMLEntities(this.doc, text),
					debug: this.debug
				}),
			getCachedMetaTags: () => this._metaTags,
			cacheMetaTags: (tags) => {
				this._metaTags = tags;
			},
			collectMetaTags: () => collectMetaTags(this.doc),
			getCachedMetadata: () => this._metadata,
			cacheMetadata: (extracted) => {
				this._metadata = extracted;
			},
			extractMetadata: (resolvedSchemaOrgData, pageMetaTags) =>
				MetadataExtractor.extract(this.doc, resolvedSchemaOrgData, pageMetaTags, options.url),
			shouldRemoveImages: () => options.removeImages === true,
			removeImages: () => removeImages(this.doc)
		});

		// RFC-2201 Story C: extractor metadata for the selector/fallback stage
		// path. Set once the source adapter classifies an extractor's
		// output; merged into whatever this invocation returns (main result,
		// fallback body, or error result) exactly like the historical
		// recursive-call wrapper did.
		let extractorStage: ExtractorStageMerge | undefined;

		// RFC-4404 Story C: engine-internal media resource bridge. The recover
		// stage collects the recovered primary resources; the normalize-stage
		// dedup module folds them into the frozen RFC-3102 resource registry.
		// Migration-only wiring — not part of the public API.
		const mediaResourceBridge: {
			inputs: readonly import('../profile/resources').ResourceInput[];
		} = { inputs: [] };

		try {
			// RFC-6201 Story B: the synchronous source-extractor routing moved
			// into the pure application helper (src/application/sync-source-recovery.ts).
			// The host below is the minimal explicit surface: working document,
			// resolved/explicit URL, schema.org data, extractor options (from the
			// merged attempt options), incumbent metadata, debug flag, session
			// base options for the selector-stage rebuild, and the attempt start.
			const url = options.url || this.doc.URL;
			const routing = routeSyncSourceExtraction({
				getWorkingDocument: () => this.doc,
				getResolvedUrl: () => url,
				getExplicitUrl: () => this.options.url,
				getSchemaOrgData: () => schemaOrgData,
				getSourceExtractorOptions: (): SourceExtractorOptions => ({
					includeReplies: options.includeReplies as SourceExtractorOptions['includeReplies'],
					language: options.language,
					fetch: options.fetch
				}),
				getMetadata: () => metadata,
				isDebug: () => this.debug,
				getBaseOptions: () => this.options,
				getStartTime: () => startTime
			});
			if (routing.kind === 'selector-adapt-error') {
				// RFC-2201 Story C: the merge was armed before the original error
				// was rethrown; the helper returns both, and this owner still
				// performs the rethrow into the canonical error handling below
				// (same semantics — no pipeline run on this branch).
				extractorStage = routing.stage;
				throw routing.error;
			}
			if (routing.kind === 'html-output') {
				// The html stage keeps the direct source response path: the helper
				// built the canonical output over the same host inputs and this
				// invocation returns it directly — no pipeline, no recursive re-entry.
				return routing.output;
			}
			if (routing.kind === 'selector') {
				// RFC-2201 Story C: the extractor-owned selector enters the cleanup
				// pipeline with scoring and hidden-element removal disabled and all
				// retry overrides dropped (options rebuilt from the session base).
				// Selector hits and recoverable misses flow through the shared
				// pipeline below — the find stage resolves the selector and falls
				// back to automatic content location on a miss — and extractor
				// metadata merges into whatever this invocation returns.
				extractorStage = routing.stage;
				options = routing.options;
			}
			// Continue if there is no extractor...

			// Evaluate mobile styles on the live source document: the working
			// clone carries no CSSOM (styleSheets) of its own. Measure small images
			// on the live source document too: computed layout needs the source's
			// window, which clones do not carry (removal itself runs on the clone by
			// attribute match). Both are cached across retries — RFC-6201 Story B:
			// the cache preparation moved into the pure application helper
			// (src/application/canonical-live-measurements.ts); measurement still
			// runs on the caller-owned read-only source document via the host.
			const { mobileStyles, smallImages } = resolveCanonicalLiveMeasurements({
				getCachedMobileStyles: () => this._mobileStyles,
				cacheMobileStyles: (styles) => {
					this._mobileStyles = styles;
				},
				measureMobileStyles: () => evaluateMobileStyles(this.sourceDoc, this.debug),
				getCachedSmallImages: () => this._smallImages,
				cacheSmallImages: (images) => {
					this._smallImages = images;
				},
				measureSmallImages: () => findSmallImages(this.sourceDoc, this.debug)
			});

			// Clone document, apply the cached mobile styles, and assemble the
			// closed pipeline input: the pure application helper
			// (src/application/canonical-attempt-assembly.ts) performs the same
			// steps in the same order with the same profileStep keys — the
			// per-attempt clone folds the entry ownership clone timed in begin()
			// (RFC-2102 Story C) into `cloneDocument` so the profile reports the
			// total cloning cost. Shadow DOM flattening and streaming SSR
			// resolution already ran once on the working document at begin()
			// (prepareDocument); the per-attempt clone inherits those results, so
			// per-retry preparation is skipped to avoid repeating it on every
			// attempt.
			const clone = assembleCanonicalAttemptClone({
				getWorkingDocument: () => this.doc,
				getEntryCloneMs: () => this._entryCloneMs,
				getMobileStyles: () => mobileStyles,
				profileStep,
				getProfile: () => profile,
				isProfiling: () => doProfile
			});

			// RFC-2202 Story B / RFC-2401 Story B: from here on, the five extraction
			// steps (find/recover/filter/normalize/export) are
			// sequenced by the pure core orchestrator through the stage adapters
			// in src/stages/ports.ts. The adapters wrap each step exactly
			// as it ran inline — same order, same profileStep keys, same debug
			// removals, same fallback paths — so the public output is unchanged;
			// only the sequencing is owned by the core orchestrator.
			// RFC-6201 Story C: the stages consume a canonical, closed-set metadata
			// view; the internal metadata cache stays outside the canonical stage
			// contract. RFC-6201 Story B: that view, the cover-image upgrade bridge
			// and the historical in-place write-back (including across retries) are
			// assembled by the pure application helpers
			// (src/application/canonical-attempt-assembly.ts over
			// src/application/canonical-stage-metadata.ts) and committed explicitly
			// after the orchestrated attempt returns.
			//
			// RFC-6201 Story C: the tail wiring — one call into the unique five-stage
			// orchestrator over the stage ports, the one-shot cover-image commit, and
			// the payload projection — is owned by the pure application helper
			// (src/application/canonical-stage-execution.ts). Errors still propagate
			// to the canonical error recovery catch below.
			const attemptInput = assembleCanonicalAttemptInput(
				{
					profileStep,
					getProfile: () => profile,
					isProfiling: () => doProfile,
					getStartTime: () => startTime,
					// RFC-6201 Story C: explicit log port — same behavior as the
					// historical session `_log`, but the stage adapters no longer reach
					// into the host. Delegates to the single `_log` implementation.
					log: (...args: unknown[]) => this._log(...args),
					getMetadata: () => metadata,
					getSchemaOrgData: () => schemaOrgData
				},
				{
					clone,
					options,
					smallImages,
					removalSink,
					extractorStage,
					mediaResourceBridge
				}
			);
			return executeCanonicalStages(this, attemptInput.input, attemptInput.commitCoverImageUpgrade);
		} catch (error) {
			// RFC-6201: the canonical error fallback moved into the pure
			// application helper (src/application/canonical-error-recovery.ts).
			// The host below is the minimal explicit surface: working document,
			// session base explicit URL, incumbent metadata, the armed extractor
			// stage merge (if any), and the attempt start timestamp.
			return recoverCanonicalAttemptError(
				{
					getWorkingDocument: () => this.doc,
					getExplicitUrl: () => this.options.url,
					getMetadata: () => metadata,
					getExtractorStage: () => extractorStage,
					getStartTime: () => startTime
				},
				error
			);
		}
	}

	// ---------------------------------------------------------------------------
	// Host helpers for the five stage adapters (src/stages/ports.ts).
	// Bodies are verbatim relocations of the historical Defuddle private
	// methods; the adapters call them exactly where the inline steps did.
	// ---------------------------------------------------------------------------

	_log(...args: unknown[]): void {
		if (this.debug) {
			console.log('Defuddle:', ...args);
		}
	}
}
