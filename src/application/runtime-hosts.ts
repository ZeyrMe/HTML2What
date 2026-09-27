/**
 * Runtime host factories + lazy cache helpers (RFC-7201 Story B/C).
 *
 * Consolidated relocation of the Story B host functions that used to be
 * exported from the application use case (src/application/extract.ts) and,
 * before that, of the retired session shell's private state helpers (the
 * shell was deleted by RFC-7201 Story C):
 * the debug log, the lazy cross-attempt caches (schema.org with its
 * extracted-flag semantics, meta tags, incumbent metadata), and the four
 * production host ports (canonical attempt execution, schema.org fallback,
 * async source recovery, canonical attempt policy). Everything here is a
 * plain function over the explicit `ExtractionRuntime` record
 * (src/application/runtime.ts); no module-level mutable state exists and
 * `runtime.doc` is never reassigned by these helpers.
 *
 * Exported for contract tests of the host/cache semantics; not public API.
 */

import type { ExtractionOptions, MetaTagItem } from '../types';
import { MetadataExtractor } from '../metadata';
import { sanitizeExtractorHtml } from '../stages/normalize/extractor-output';
import {
	applySchemaOrgFallback,
	type SchemaOrgFallbackHost
} from './schema-org-fallback';
import { extractSchemaOrgData } from '../stages/find/schema-org-data';
import { decodeHTMLEntities } from '../utils/dom';
import { collectMetaTags } from './meta-tags';
import type { ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	executeCanonicalAttempt,
	type CanonicalAttemptExecutionHost
} from './canonical-attempt-execution';
import { buildEmptyDocumentCanonicalExport } from './canonical-attempt-fallbacks';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { AsyncSourceRecoveryHost } from './async-source-recovery';
import type { CanonicalAttemptPolicyHost } from './canonical-attempt-policy';
import type { ExtractionRuntime } from './runtime';

/** Debug log port over the runtime record (historical `session._log`). */
export function logRuntime(
	runtime: ExtractionRuntime,
	...args: unknown[]
): void {
	if (runtime.debug) {
		console.log('html2md:', ...args);
	}
}

/**
 * Lazily extract and cache schema.org data. Must be called before
 * preparation-derived attempts strip script tags from the working document.
 * Preserves the historical extracted-flag semantics: a cached miss (extracted,
 * value `undefined`) is distinct from never-extracted.
 */
export function getRuntimeSchemaOrgData(runtime: ExtractionRuntime): unknown {
	if (!runtime.schemaOrgExtracted) {
		runtime.schemaOrgData = extractSchemaOrgData({
			doc: runtime.doc,
			decodeHtmlEntities: (text: string): string => decodeHTMLEntities(runtime.doc, text),
			debug: runtime.debug
		});
		runtime.schemaOrgExtracted = true;
	}
	return runtime.schemaOrgData;
}

/**
 * Cached meta tags across attempts (extraction runs at most once per
 * runtime).
 */
export function getRuntimeMetaTags(runtime: ExtractionRuntime): MetaTagItem[] {
	runtime.metaTags ??= collectMetaTags(runtime.doc);
	return runtime.metaTags;
}

/**
 * Cached incumbent metadata across attempts (extraction runs at most once
 * per runtime; consumes the schema.org and meta-tag caches).
 */
export function getRuntimeMetadata(
	runtime: ExtractionRuntime
): ExtractionMetadataSnapshot {
	runtime.metadata ??= MetadataExtractor.extract(
		runtime.doc,
		getRuntimeSchemaOrgData(runtime),
		getRuntimeMetaTags(runtime),
		runtime.options.url || runtime.doc.URL
	);
	return runtime.metadata;
}

/**
 * Host port for the canonical attempt-execution helper (RFC-7201 Story B):
 * the explicit, minimal runtime view the helper may touch — live getters
 * over the runtime state plus the cross-attempt caches. No other runtime
 * internals are exposed; the helper owns the attempt sequence. An explicit
 * attempt document is consumed as a closed-over explicit input only —
 * `runtime.doc` is never reassigned. Exported for contract tests; not
 * public API.
 */
export function createAttemptExecutionHost(
	runtime: ExtractionRuntime,
	attemptDocument?: Document
): CanonicalAttemptExecutionHost {
	const workingDocument = attemptDocument ?? runtime.doc;
	return {
		getWorkingDocument: () => workingDocument,
		getSourceDocument: () => runtime.sourceDoc,
		getContext: () => runtime.context,
		getBaseOptions: () => runtime.options,
		isDebug: () => runtime.debug,
		getEntryCloneMs: () => runtime.entryCloneMs,
		log: (...args: unknown[]) => logRuntime(runtime, ...args),
		// Preserves the historical extracted-flag semantics: a cached miss
		// (extracted, value undefined) is distinct from never-extracted.
		getCachedSchemaOrgData: () =>
			runtime.schemaOrgExtracted ? runtime.schemaOrgData : undefined,
		cacheSchemaOrgData: (data) => {
			runtime.schemaOrgData = data;
			runtime.schemaOrgExtracted = true;
		},
		getCachedMetaTags: () => runtime.metaTags,
		cacheMetaTags: (tags) => {
			runtime.metaTags = tags;
		},
		getCachedMetadata: () => runtime.metadata,
		cacheMetadata: (extracted) => {
			runtime.metadata = extracted;
		},
		getCachedMobileStyles: () => runtime.mobileStyles,
		cacheMobileStyles: (styles) => {
			runtime.mobileStyles = styles;
		},
		getCachedSmallImages: () => runtime.smallImages,
		cacheSmallImages: (images) => {
			runtime.smallImages = images;
		}
	};
}

/**
 * Run one extraction attempt with the given options override over the
 * explicit runtime record. One attempt = extractor routing, an independent
 * working clone, and the five-stage orchestrated pipeline. No retry
 * decisions are made here. The attempt body is canonical-only: every branch
 * (empty document, extractor html stage, orchestrated pipeline, error
 * fallback) builds a `CanonicalStageExport` directly; the application
 * boundary guards the closed stage contract before assembling the canonical
 * extraction result. Exported for contract tests; not public API.
 */
export function runCanonicalAttemptOnRuntime(
	runtime: ExtractionRuntime,
	overrideOptions: Partial<ExtractionOptions> = {},
	attemptDocument?: Document
): CanonicalStageExport {
	const startTime = Date.now();
	const attemptDoc = attemptDocument ?? runtime.doc;
	if (!attemptDoc.documentElement) {
		return buildEmptyDocumentCanonicalExport(Date.now() - startTime);
	}
	return executeCanonicalAttempt(
		createAttemptExecutionHost(runtime, attemptDocument),
		overrideOptions,
		startTime
	);
}

/**
 * Host port for the schema.org recovery helper (RFC-6201 Story B, RFC-7201
 * Story B over the runtime record): the explicit, minimal runtime view the
 * helper may touch — working document access, one canonical attempt over an
 * explicit sanitized clone, schema HTML sanitization against that clone, and
 * the debug log. The runtime itself never swaps its working document.
 * Exported for contract tests; not public API.
 */
export function createSchemaOrgFallbackHost(
	runtime: ExtractionRuntime
): SchemaOrgFallbackHost {
	return {
		getWorkingDocument: (): Document => runtime.doc,
		runCanonicalAttempt: (overrideOptions, document) =>
			runCanonicalAttemptOnRuntime(runtime, overrideOptions, document),
		sanitizeSchemaHtml: (schemaText: string, document: Document): string =>
			sanitizeExtractorHtml(document, schemaText, runtime.options.url, runtime.debug),
		log: (...args: unknown[]): void => logRuntime(runtime, ...args)
	};
}

/**
 * Host port for the async source-extractor recovery helper (RFC-6201 Story
 * B, RFC-7201 Story B over the runtime record): the explicit, minimal
 * runtime view the helper may touch — working document, resolved/explicit
 * effective URL, extractor options, schema.org data, the metadata cache,
 * and the debug flag. Exported for contract tests; not public API.
 */
export function createAsyncSourceRecoveryHost(
	runtime: ExtractionRuntime
): AsyncSourceRecoveryHost {
	return {
		getWorkingDocument: (): Document => runtime.doc,
		getResolvedUrl: (): string => runtime.options.url || runtime.doc.URL,
		getExplicitUrl: (): string | undefined => runtime.options.url,
		getSchemaOrgData: (): unknown => getRuntimeSchemaOrgData(runtime),
		getSourceExtractorOptions: () => ({
			includeReplies: runtime.options.includeReplies ?? 'extractors',
			language: runtime.options.language,
			fetch: runtime.options.fetch
		}),
		getMetadata: () => getRuntimeMetadata(runtime),
		isDebug: (): boolean => runtime.debug
	};
}

/**
 * Host port for the canonical attempt retry-policy executor (RFC-6201 Story
 * B/D, RFC-7201 Story B over the runtime record): the explicit, minimal
 * runtime view the executor may touch — one canonical attempt,
 * working-document access for hidden-selector resolution, the schema.org
 * fallback application, the debug log, and the abort boundary. The use
 * case itself owns no legacy retry sequencing. Exported for contract
 * tests; not public API.
 */
export function createCanonicalAttemptPolicyHost(
	runtime: ExtractionRuntime,
	checkAborted: (boundary: string) => void
): CanonicalAttemptPolicyHost {
	return {
		runCanonicalAttempt: (overrideOptions) =>
			runCanonicalAttemptOnRuntime(runtime, overrideOptions),
		getWorkingDocument: (): Document => runtime.doc,
		applySchemaOrgFallback: (schemaText, incumbentStage) =>
			applySchemaOrgFallback(createSchemaOrgFallbackHost(runtime), schemaText, incumbentStage),
		log: (...args: unknown[]): void => logRuntime(runtime, ...args),
		throwIfAborted: checkAborted
	};
}
