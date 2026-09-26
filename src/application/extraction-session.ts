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
import { ExtractionOptions, MetaTagItem } from '../types';
import { type CanonicalStageExport } from './contracts/canonical-extraction';
import { buildEmptyDocumentCanonicalExport } from './canonical-attempt-fallbacks';
import { type ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	executeCanonicalAttempt,
	type CanonicalAttemptExecutionHost
} from './canonical-attempt-execution';
import { extractSchemaOrgData } from '../stages/find/schema-org-data';
import { decodeHTMLEntities } from '../utils/dom';
import { collectMetaTags } from './meta-tags';
import { createProcessingContext, type ProcessingContext } from '../core/input/create-context';
import { prepareDocument } from '../core/input/prepare/runner';
import { createShadowDomPass } from '../core/input/prepare/shadow-dom';
import { createStreamingSsrPass } from '../core/input/prepare/streaming-ssr';
import { normalizeAttributeCasing } from '../core/input/prepare/attribute-casing';
import { type MobileStyleChange } from '../core/input/prepare/mobile-styles';
import { cloneDocument } from '../dom/clone-document';
import { WorkingDocumentCloneError, ReadInputError } from './errors';

/** Pipeline defaults merged once at the context-creating entry (RFC-2101 Story C). */
const DEFAULT_PARSE_OPTIONS: ExtractionOptions = {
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
	// mutation. The application schema.org recovery helper
	// (src/application/schema-org-fallback.ts) passes a sanitized clone as an
	// explicit retry input; it never reassigns this session-owned document.
	doc: Document;
	// Caller-owned, read-only input document. Kept for reads that need the
	// live document's window (styleSheets, computed layout, shadow roots);
	// nothing may ever write to it.
	readonly sourceDoc: Document;
	readonly options: ExtractionOptions;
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

	constructor(doc: Document, options: ExtractionOptions = {}) {
		const contextResult = createProcessingContext({
			document: doc,
			url: normalizeExplicitUrl(options.url)
		});
		if (!contextResult.ok) {
			throw new ReadInputError(contextResult.error);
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
			throw new WorkingDocumentCloneError(cloneResult.error);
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
	 * fallback) builds a `CanonicalStageExport` directly; the application
	 * boundary (src/application/extract.ts) guards the closed stage contract
	 * before assembling the canonical extraction result.
	 *
	 * RFC-6201 Story B: after the empty-document guard the whole attempt
	 * body — merged options, removal sink, pre-context, sync source routing,
	 * live measurements, clone/input assembly, stage execution, and canonical
	 * error recovery — moved verbatim into the pure application helper
	 * (src/application/canonical-attempt-execution.ts). This method is now a
	 * thin delegating wrapper with the same signature; the session retains
	 * only state/caches and the narrow host callbacks the helper needs.
	 */
	runAttemptCanonical(
		overrideOptions: Partial<ExtractionOptions> = {},
		attemptDocument?: Document
	): CanonicalStageExport {
		const startTime = Date.now();
		const attemptDoc = attemptDocument ?? this.doc;
		if (!attemptDoc.documentElement) {
			return buildEmptyDocumentCanonicalExport(Date.now() - startTime);
		}
		if (attemptDocument !== undefined) {
			return executeCanonicalAttempt(this.attemptExecutionHost(attemptDocument), overrideOptions, startTime);
		}
		return executeCanonicalAttempt(this.attemptExecutionHost(), overrideOptions, startTime);
	}

	/**
	 * Narrow host surface for the attempt-execution helper: live getters over
	 * the session state plus the cross-attempt caches. No other session
	 * internals are exposed; the helper owns the attempt sequence.
	 */
	private attemptExecutionHost(attemptDocument?: Document): CanonicalAttemptExecutionHost {
		// RFC-6201 Story B: an explicit attempt document is consumed as a
		// closed-over explicit input only — `this.doc` is never assigned.
		const workingDocument = attemptDocument ?? this.doc;
		return {
			getWorkingDocument: () => workingDocument,
			getSourceDocument: () => this.sourceDoc,
			getContext: () => this.context,
			getBaseOptions: () => this.options,
			isDebug: () => this.debug,
			getEntryCloneMs: () => this._entryCloneMs,
			log: (...args: unknown[]) => this._log(...args),
			// Preserves the historical extracted-flag semantics: a cached miss
			// (extracted, value undefined) is distinct from never-extracted.
			getCachedSchemaOrgData: () =>
				this._schemaOrgExtracted ? this._schemaOrgData : undefined,
			cacheSchemaOrgData: (data) => {
				this._schemaOrgData = data;
				this._schemaOrgExtracted = true;
			},
			getCachedMetaTags: () => this._metaTags,
			cacheMetaTags: (tags) => {
				this._metaTags = tags;
			},
			getCachedMetadata: () => this._metadata,
			cacheMetadata: (extracted) => {
				this._metadata = extracted;
			},
			getCachedMobileStyles: () => this._mobileStyles,
			cacheMobileStyles: (styles) => {
				this._mobileStyles = styles;
			},
			getCachedSmallImages: () => this._smallImages,
			cacheSmallImages: (images) => {
				this._smallImages = images;
			}
		};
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
