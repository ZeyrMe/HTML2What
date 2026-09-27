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
 *    (RFC-2101/2102) through the extraction session;
 * 3. evaluates the frozen retry fact matrix as `AttemptPolicy` rules
 *    (`src/core/pipeline/attempt-policy.ts`) — no retry or fallback decision
 *    lives in the facade or in stage functions;
 * 4. invokes the unique orchestrator once per attempt, each on an independent
 *    working clone, via the canonical stage ports composed by the stage-execution helper;
 * 5. emits the canonical extraction result.
 *
 * Dependency direction (RFC-2401): facade -> this module -> core orchestrator
 * -> stage ports. This module never imports the facade, and the facade never
 * imports stage/handler/extractor/markdown implementations.
 */

import type { ExtractionOptions } from '../types';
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
import { ExtractionSession } from './extraction-session';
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

/**
 * Host port for the schema.org recovery helper (RFC-6201 Story B): the
 * explicit, minimal session view the helper may touch — working document
 * access, one canonical attempt over an explicit sanitized clone, schema
 * HTML sanitization against that clone, and the debug log. The session
 * itself no longer owns the fallback, and its working document is never
 * swapped.
 */
function createSchemaOrgFallbackHost(session: ExtractionSession): SchemaOrgFallbackHost {
	return {
		getWorkingDocument: (): Document => session.doc,
		runCanonicalAttempt: (overrideOptions, document) =>
			session.runAttemptCanonical(overrideOptions, document),
		sanitizeSchemaHtml: (schemaText: string, document: Document): string =>
			sanitizeExtractorHtml(document, schemaText, session.options.url, session.debug),
		log: (...args: unknown[]): void => session._log(...args)
	};
}

/**
 * Host port for the async source-extractor recovery helper (RFC-6201 Story
 * B): the explicit, minimal session view the helper may touch — working
 * document, resolved/explicit effective URL, extractor options, schema.org
 * data, the metadata cache, and the debug flag. The session itself no
 * longer owns the async fallback.
 */
function createAsyncSourceRecoveryHost(session: ExtractionSession): AsyncSourceRecoveryHost {
	return {
		getWorkingDocument: (): Document => session.doc,
		getResolvedUrl: (): string => session.options.url || session.doc.URL,
		getExplicitUrl: (): string | undefined => session.options.url,
		getSchemaOrgData: (): unknown => session.getSchemaOrgData(),
		getSourceExtractorOptions: () => ({
			includeReplies: session.options.includeReplies ?? 'extractors',
			language: session.options.language,
			fetch: session.options.fetch
		}),
		getMetadata: () => session.getMetadata(),
		isDebug: (): boolean => session.debug
	};
}

/**
 * Host port for the canonical attempt retry-policy executor (RFC-6201
 * Story B/D): the explicit, minimal session view the executor may touch —
 * one canonical attempt, working-document access for hidden-selector
 * resolution, the schema.org fallback application, the debug log, and the
 * abort boundary. The use case itself no longer owns the legacy retry
 * sequencing.
 */
function createCanonicalAttemptPolicyHost(
	session: ExtractionSession,
	checkAborted: (boundary: string) => void
): CanonicalAttemptPolicyHost {
	return {
		runCanonicalAttempt: (overrideOptions) => session.runAttemptCanonical(overrideOptions),
		getWorkingDocument: (): Document => session.doc,
		applySchemaOrgFallback: (schemaText, incumbentStage) =>
			applySchemaOrgFallback(createSchemaOrgFallbackHost(session), schemaText, incumbentStage),
		log: (...args: unknown[]): void => session._log(...args),
		throwIfAborted: checkAborted
	};
}

/**
 * Host port for the canonical async extraction orchestrator (RFC-6201 Story
 * B/D): the explicit, minimal surface the helper may touch — the resolved
 * DOM-free source fallback policy (the RFC-6201 §2.1 redefinition of the
 * retired legacy async switch via the internal `disableAsyncSources`
 * capability knob), both async source-extraction runners, and the
 * synchronous canonical attempt chain. The use-case boundary keeps only the
 * fail-closed stage-payload guard and the abort failure mapping.
 */
function createCanonicalAsyncExtractionHost(
	session: ExtractionSession,
	runSyncCanonicalExtraction: () => CanonicalStageExport
): CanonicalAsyncExtractionHost {
	return {
		getSourceFallbackPolicy: () => resolveSourceFallbackPolicy({
			disableAsyncSources: session.options.disableAsyncSources
		}),
		tryPreferredAsyncExtraction: () =>
			tryAsyncSourceExtraction(
				createAsyncSourceRecoveryHost(session),
				runPreferredAsyncExtractor,
			),
		runSyncCanonicalExtraction,
		tryAsyncFallbackExtraction: () =>
			tryAsyncSourceExtraction(
				createAsyncSourceRecoveryHost(session),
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
 * Create the production extraction runtime for one request. The session (and
 * its processing context) is created once; invalid input throws
 * `ReadInputError` (engine-internal structured input error; the pre-fork
 * `Defuddle*` classes were renamed by the RFC-6201 Story C/D closeout).
 */
export function createApplicationExtraction(request: ExtractionRequest<Document>): ApplicationExtraction {
	// URL precedence: an explicitly provided `request.url` overrides
	// `options.url`. An empty string passes through as-is and the session's
	// `normalizeExplicitUrl` treats it as "unspecified" (document/base href
	// resolution takes over), so only a non-empty request URL wins.
	const options: ExtractionOptions = request.url !== undefined
		? { ...request.options, url: request.url }
		: request.options;
	const signal = request.signal;
	const checkAborted = (boundary: string): void => throwIfAborted(signal, boundary);
	const session = new ExtractionSession(request.document, options);

	const extractCanonicalAttempt = (attempts: AttemptSummary[]): CanonicalAttempt => {
		checkAborted('before synchronous extraction');
		session.begin();
		checkAborted(`before initial attempt`);
		const initial: CanonicalAttempt = {
			stage: session.runAttemptCanonical(),
			schemaOrgData: session.getSchemaOrgData(),
		};
		return runCanonicalAttemptPolicy(createCanonicalAttemptPolicyHost(session, checkAborted), initial, attempts);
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
					createCanonicalAsyncExtractionHost(session, () => {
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
			return session.effectiveUrl;
		}
	};
}

export type { AttemptRule };
