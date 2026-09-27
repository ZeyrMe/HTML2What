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
import type { ProcessingContext } from '../core/input/create-context';
import type { MobileStyleChange } from '../core/input/prepare/mobile-styles';
import {
	createExtractionRuntimeBase,
	prepareRuntimeDocument,
	type ExtractionRuntime
} from './runtime';

export class ExtractionSession {
	// The explicit runtime record (RFC-7201 Story A): source/working
	// documents, context, merged options, and the cross-attempt caches all
	// live on this single record. The session is a thin facade over it so no
	// second cache state exists.
	private readonly runtime: ExtractionRuntime;

	// runtime.doc is the engine-owned working document (RFC-2102 Story B):
	// begin() replaces the caller's document with a clone before the first
	// mutation. The application schema.org recovery helper
	// (src/application/schema-org-fallback.ts) passes a sanitized clone as an
	// explicit retry input; it never reassigns this session-owned document.
	get doc(): Document {
		return this.runtime.doc;
	}
	// Caller-owned, read-only input document. Kept for reads that need the
	// live document's window (styleSheets, computed layout, shadow roots);
	// nothing may ever write to it.
	get sourceDoc(): Document {
		return this.runtime.sourceDoc;
	}
	get options(): ExtractionOptions {
		return this.runtime.options;
	}
	get context(): ProcessingContext {
		return this.runtime.context;
	}
	get debug(): boolean {
		return this.runtime.debug;
	}

	constructor(doc: Document, options: ExtractionOptions = {}) {
		// Invalid input keeps the historical fail-closed ReadInputError
		// semantics, thrown at construction time.
		this.runtime = createExtractionRuntimeBase(doc, options);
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
		// RFC-7201 Story A: the preparation body (timed ownership clone,
		// shadow-DOM/streaming-SSR passes, attribute-casing normalization)
		// lives in the runtime preparation boundary. Clone failures throw a
		// structured error and never fall back to mutating the source.
		prepareRuntimeDocument(this.runtime);
	}

	/**
	 * Lazily extract and cache schema.org data. Must be called before
	 * begin()-derived attempts strip script tags from the working document.
	 */
	getSchemaOrgData(): unknown {
		if (!this.runtime.schemaOrgExtracted) {
			this.runtime.schemaOrgData = extractSchemaOrgData({
				doc: this.doc,
				decodeHtmlEntities: (text) => decodeHTMLEntities(this.doc, text),
				debug: this.debug
			});
			this.runtime.schemaOrgExtracted = true;
		}
		return this.runtime.schemaOrgData;
	}

	/**
	 * Cached meta tags across attempts (RFC-6201 Story B: the cache is now
	 * exposed as an explicit getter for the application async source recovery
	 * host; extraction runs at most once per session).
	 */
	getMetaTags(): MetaTagItem[] {
		this.runtime.metaTags ??= collectMetaTags(this.doc);
		return this.runtime.metaTags;
	}

	/**
	 * Cached incumbent metadata across attempts (RFC-6201 Story B: the cache
	 * is exposed as an explicit getter for the application async source
	 * recovery host; extraction runs at most once per session).
	 */
	getMetadata(): ExtractionMetadataSnapshot {
		this.runtime.metadata ??= MetadataExtractor.extract(
			this.doc,
			this.getSchemaOrgData(),
			this.getMetaTags(),
			this.options.url || this.doc.URL
		);
		return this.runtime.metadata;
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
			getEntryCloneMs: () => this.runtime.entryCloneMs,
			log: (...args: unknown[]) => this._log(...args),
			// Preserves the historical extracted-flag semantics: a cached miss
			// (extracted, value undefined) is distinct from never-extracted.
			getCachedSchemaOrgData: () =>
				this.runtime.schemaOrgExtracted ? this.runtime.schemaOrgData : undefined,
			cacheSchemaOrgData: (data) => {
				this.runtime.schemaOrgData = data;
				this.runtime.schemaOrgExtracted = true;
			},
			getCachedMetaTags: () => this.runtime.metaTags,
			cacheMetaTags: (tags) => {
				this.runtime.metaTags = tags;
			},
			getCachedMetadata: () => this.runtime.metadata,
			cacheMetadata: (extracted) => {
				this.runtime.metadata = extracted;
			},
			getCachedMobileStyles: () => this.runtime.mobileStyles,
			cacheMobileStyles: (styles) => {
				this.runtime.mobileStyles = styles;
			},
			getCachedSmallImages: () => this.runtime.smallImages,
			cacheSmallImages: (images) => {
				this.runtime.smallImages = images;
			}
		};
	}

	// ---------------------------------------------------------------------------
	// Host helpers for the five canonical stage modules.
	// Bodies are verbatim relocations of the historical Defuddle private
	// methods; the adapters call them exactly where the inline steps did.
	// ---------------------------------------------------------------------------

	_log(...args: unknown[]): void {
		if (this.runtime.debug) {
			console.log('html2md:', ...args);
		}
	}
}
