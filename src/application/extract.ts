/**
 * Application extraction use case (RFC-2401 Story B).
 *
 * The single production runtime owner between the public extraction
 * entries (the historical `Defuddle` facade in `src/defuddle.ts` was
 * deleted by RFC-6201 Story D batch 3) and the unique five-stage orchestrator
 * (src/core/pipeline/orchestrator.ts). It:
 *
 * 1. consumes an `ExtractionRequest` (RFC-2401 Story A contract);
 * 2. performs preparation (RFC-2103) and the context/ownership clone
 *    (RFC-2101/2102) through the explicit extraction runtime record
 *    (RFC-7201: `src/application/runtime.ts` — the production path no
 *    longer hosts state on `ExtractionSession`, which remains only for
 *    the Story C closeout);
 * 3. evaluates the frozen retry fact matrix as `AttemptPolicy` rules
 *    (`src/core/pipeline/attempt-policy.ts`) — no retry or fallback decision
 *    lives in the boundary or in stage functions;
 * 4. invokes the unique orchestrator once per attempt, each on an independent
 *    working clone, via the canonical stage ports composed by the stage-execution helper;
 * 5. emits the canonical extraction result.
 *
 * Dependency direction (RFC-2401): entries -> this module -> core orchestrator
 * -> stage ports. This module never imports the facade, and the facade never
 * imports stage/handler/extractor/markdown implementations.
 */

import type { ExtractionOptions, MetaTagItem } from '../types';
import {
	runAsyncExtractor,
	runPreferredAsyncExtractor
} from '../sources/execution';
import { resolveSourceFallbackPolicy } from '../sources/fallback-policy';
import type { AttemptRule } from '../core/pipeline/attempt-policy';
import { OrchestratorAbortError } from '../core/pipeline/orchestrator';
import type {
	AttemptSummary,
	ExtractionRequest
} from './contracts/extraction';
import type {
	CanonicalExtractionDiagnostic,
	CanonicalExtractionResult,
	CanonicalExtractionSuccess,
	CanonicalStageExport,
} from './contracts/canonical-extraction';
import { isCanonicalStageExport } from './contracts/canonical-extraction';
import { CanonicalStageContractError } from './errors';
import { getDiagnosticDefinition } from '../diagnostics/catalog';
import { sanitizeExtractorHtml } from '../stages/normalize/extractor-output';
import {
	applySchemaOrgFallback,
	type SchemaOrgFallbackHost
} from './schema-org-fallback';
import {
	runCanonicalAttemptPolicy,
	type CanonicalAttempt,
	type CanonicalAttemptPolicyHost
} from './canonical-attempt-policy';
import {
	tryAsyncSourceExtraction,
	type AsyncSourceRecoveryHost
} from './async-source-recovery';
import {
	runCanonicalAsyncExtraction,
	type CanonicalAsyncExtractionHost
} from './canonical-async-extraction';
import {
	executeCanonicalAttempt,
	type CanonicalAttemptExecutionHost
} from './canonical-attempt-execution';
import { buildEmptyDocumentCanonicalExport } from './canonical-attempt-fallbacks';
import { extractSchemaOrgData } from '../stages/find/schema-org-data';
import { decodeHTMLEntities } from '../utils/dom';
import { collectMetaTags } from './meta-tags';
import { MetadataExtractor } from '../metadata';
import type { ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	createExtractionRuntimeBase,
	prepareRuntimeDocument,
	type ExtractionRuntime
} from './runtime';

/**
 * Public handle returned by `createApplicationExtraction`. The facade holds
 * one handle per Defuddle instance and delegates its public methods here.
 */
export interface ApplicationExtraction {
	/**
	 * Async extraction expressed in the canonical contract (RFC-6201
	 * Story B). Returns the canonical success/failure union.
	 */
	extractCanonicalAsync(): Promise<CanonicalExtractionResult>;
	/** Effective page URL resolved by the processing context. */
	readonly effectiveUrl: string | undefined;
}

/** Throw `OrchestratorAbortError` when the request's signal is already aborted. */
function throwIfAborted(signal: AbortSignal | undefined, boundary: string): void {
	if (signal?.aborted) {
		throw new OrchestratorAbortError(`extraction aborted ${boundary}`);
	}
}

// ---------------------------------------------------------------------------
// Runtime state accessors (RFC-7201 Story B).
//
// These plain functions are the verbatim relocation of the historical
// `ExtractionSession` private state helpers: the debug log and the lazy
// cross-attempt caches. Bodies are unchanged except that `this._x` reads and
// writes the explicit runtime record. Exported for contract tests of the
// cache semantics; not public API.
// ---------------------------------------------------------------------------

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
 * fallback) builds a `CanonicalStageExport` directly; the boundary below
 * guards the closed stage contract before assembling the canonical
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
 * Host port for the canonical attempt retry-policy executor (RFC-6201
 * Story B/D, RFC-7201 Story B over the runtime record): the explicit,
 * minimal runtime view the executor may touch — one canonical attempt,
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

/**
 * Host port for the canonical async extraction orchestrator (RFC-6201
 * Story B/D, RFC-7201 Story B over the runtime record): the explicit,
 * minimal surface the helper may touch — the resolved DOM-free source
 * fallback policy (the RFC-6201 §2.1 redefinition of the retired legacy
 * async switch via the internal `disableAsyncSources` capability knob),
 * both async source-extraction runners, and the synchronous canonical
 * attempt chain. The use-case boundary keeps only the fail-closed
 * stage-payload guard and the abort failure mapping.
 */
function createCanonicalAsyncExtractionHost(
	runtime: ExtractionRuntime,
	runSyncCanonicalExtraction: () => CanonicalStageExport
): CanonicalAsyncExtractionHost {
	return {
		getSourceFallbackPolicy: () => resolveSourceFallbackPolicy({
			disableAsyncSources: runtime.options.disableAsyncSources
		}),
		tryPreferredAsyncExtraction: () =>
			tryAsyncSourceExtraction(
				createAsyncSourceRecoveryHost(runtime),
				runPreferredAsyncExtractor,
			),
		runSyncCanonicalExtraction,
		tryAsyncFallbackExtraction: () =>
			tryAsyncSourceExtraction(
				createAsyncSourceRecoveryHost(runtime),
				runAsyncExtractor,
			),
	};
}

/**
 * Assemble the canonical extraction result from a canonical stage payload.
 * RFC-6201 Story C: the pipeline is canonical end-to-end — there is no legacy
 * response shape or legacy-to-canonical projection on this path. The
 * boundary is fail-closed: a stage payload that violates the closed
 * `CanonicalStageExport` contract throws `CanonicalStageContractError`
 * instead of becoming a malformed success result.
 *
 * Exported for contract tests of the fail-closed boundary; not public API.
 */
export function assembleCanonicalExtractionResult(
	stage: unknown,
): CanonicalExtractionResult {
	if (!isCanonicalStageExport(stage)) {
		throw new CanonicalStageContractError(
			'the five-stage export payload failed the closed CanonicalStageExport guard'
		);
	}
	const diagnostics: CanonicalExtractionDiagnostic[] = [];
	for (const record of stage.observability.diagnostics ?? []) {
		diagnostics.push(
			Object.freeze({
				code: record.code,
				path:
					record.location?.kind === 'profile-path'
						? record.location.value
						: `/diagnostics/${record.stage}`,
				message: getDiagnosticDefinition(record.code)?.message ?? record.code,
			}),
		);
	}
	const success: CanonicalExtractionSuccess = {
		status: 'success',
		contentHtml: stage.contentHtml,
		metadata: Object.freeze({
			title: stage.metadata.title,
			description: stage.metadata.description,
			author: stage.metadata.author,
			published: stage.metadata.published,
			site: stage.metadata.site,
		}),
		...(stage.extractorType ? { extractorType: stage.extractorType } : {}),
		...(stage.variables ? { variables: Object.freeze({ ...stage.variables }) } : {}),
		...(diagnostics.length > 0 ? { diagnostics: Object.freeze(diagnostics) } : {}),
		timing: Object.freeze({ parseMs: stage.observability.parseMs }),
	};
	return Object.freeze(success);
}

/**
 * Create the production extraction runtime for one request. The runtime
 * record (and its processing context) is created once; invalid input throws
 * `ReadInputError` (engine-internal structured input error; the pre-fork
 * `Defuddle*` classes were renamed by the RFC-6201 Story C/D closeout).
 */
export function createApplicationExtraction(request: ExtractionRequest<Document>): ApplicationExtraction {
	// URL precedence: an explicitly provided `request.url` overrides
	// `options.url`. An empty string passes through as-is and the runtime's
	// `normalizeExplicitUrl` treats it as "unspecified" (document/base href
	// resolution takes over), so only a non-empty request URL wins.
	const options: ExtractionOptions = request.url !== undefined
		? { ...request.options, url: request.url }
		: request.options;
	const signal = request.signal;
	const checkAborted = (boundary: string): void => throwIfAborted(signal, boundary);
	const runtime = createExtractionRuntimeBase(request.document, options);

	const extractCanonicalAttempt = (attempts: AttemptSummary[]): CanonicalAttempt => {
		checkAborted('before synchronous extraction');
		prepareRuntimeDocument(runtime);
		checkAborted(`before initial attempt`);
		const initial: CanonicalAttempt = {
			stage: runCanonicalAttemptOnRuntime(runtime),
			schemaOrgData: getRuntimeSchemaOrgData(runtime),
		};
		return runCanonicalAttemptPolicy(createCanonicalAttemptPolicyHost(runtime, checkAborted), initial, attempts);
	};

	return {
		extractCanonicalAsync: async (): Promise<CanonicalExtractionResult> => {
			// RFC-6201 Story B/D: the async-first / wordCount-0 fallback
			// orchestration moved into the pure application helper
			// (src/application/canonical-async-extraction.ts) — same order, same
			// gates, same error-swallowing async runners. The in-flight P2
			// extraction is reused internally, and the fail-closed stage-payload
			// guard runs exactly once here. Abort (cooperative
			// cancellation) becomes the union's `aborted` member; invariant/
			// dependency errors still throw, matching the retained policy for
			// unexpected engine contract violations.
			let result: CanonicalStageExport;
			try {
				result = await runCanonicalAsyncExtraction(
					createCanonicalAsyncExtractionHost(runtime, () => {
						const attempts: AttemptSummary[] = [];
						return extractCanonicalAttempt(attempts).stage;
					}),
				);
			} catch (error) {
				if (error instanceof OrchestratorAbortError) {
					return Object.freeze({
						status: 'failure',
						code: 'aborted',
						message: 'extraction was aborted before completion',
					});
				}
				throw error;
			}
			return assembleCanonicalExtractionResult(result);
		},
		get effectiveUrl(): string | undefined {
			return runtime.context.source.url;
		}
	};
}

export type { AttemptRule };
