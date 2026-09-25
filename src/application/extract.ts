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
 *    working clone, via the stage adapters in src/stages/ports.ts;
 * 5. emits the canonical extraction result.
 *
 * Dependency direction (RFC-2401): facade -> this module -> core orchestrator
 * -> stage ports. This module never imports the facade, and the facade never
 * imports stage/handler/extractor/markdown implementations.
 */

import type { DefuddleOptions } from '../types';
import {
	runAsyncExtractor,
	runPreferredAsyncExtractor
} from '../sources/execution';
import {
	ATTEMPT_POLICY_RULES,
	acceptAttempt,
	shouldAttempt,
	type AttemptFacts,
	type AttemptOptionsOverride,
	type AttemptRule
} from '../core/pipeline/attempt-policy';
import { OrchestratorAbortError } from '../core/pipeline/orchestrator';
import type {
	AttemptSummary,
	CanonicalAttemptFacts,
	ExtractionRequest
} from './contracts/extraction';
import type {
	CanonicalExtractionDiagnostic,
	CanonicalExtractionResult,
	CanonicalExtractionSuccess,
	CanonicalStageExport,
} from './contracts/canonical-extraction';
import { getDiagnosticDefinition } from '../diagnostics/catalog';
import { getSchemaText } from '../stages/find/schema';
import { findLargestHiddenContentSelector } from '../stages/find/hidden-content';
import { countHtmlWords } from '../utils';
import { sanitizeExtractorHtml } from '../stages/normalize/extractor-output';
import {
	applySchemaOrgFallback,
	type SchemaOrgFallbackHost
} from './schema-org-fallback';
import { ExtractionSession } from './extraction-session';
import {
	tryAsyncSourceExtraction,
	type AsyncSourceRecoveryHost
} from './async-source-recovery';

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

interface CanonicalAttempt {
	readonly stage: CanonicalStageExport;
	readonly schemaOrgData: unknown;
}

function attemptFactsOf(attempt: CanonicalAttempt): CanonicalAttemptFacts {
	return {
		contentHtml: attempt.stage.contentHtml,
		wordCount: attempt.stage.observability.wordCount,
		schemaOrgData: attempt.schemaOrgData,
		metadata: {
			title: attempt.stage.metadata.title,
			description: attempt.stage.metadata.description,
			author: attempt.stage.metadata.author,
			published: attempt.stage.metadata.published,
			site: attempt.stage.metadata.site,
		},
	};
}

function outcomeOf(facts: CanonicalAttemptFacts): { wordCount: number; contentLength: number } {
	return { wordCount: facts.wordCount, contentLength: facts.contentHtml.length };
}

/**
 * Host port for the schema.org recovery helper (RFC-6201 Story B): the
 * explicit, minimal session view the helper may touch — working document
 * access/swap, one canonical attempt, schema HTML sanitization, and the
 * debug log. The session itself no longer owns the fallback.
 */
function createSchemaOrgFallbackHost(session: ExtractionSession): SchemaOrgFallbackHost {
	return {
		getWorkingDocument: (): Document => session.doc,
		replaceWorkingDocument: (doc: Document): void => {
			session.doc = doc;
		},
		runCanonicalAttempt: (overrideOptions) => session.runAttemptCanonical(overrideOptions),
		sanitizeSchemaHtml: (schemaText: string): string =>
			sanitizeExtractorHtml(session.doc, schemaText, session.options.url, session.debug),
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
 * Evaluate the frozen AttemptPolicy rules against the incumbent result and
 * execute the triggered attempts. Rule-by-rule semantics are the ones frozen
 * in docs/stories/2401-story-a-retry-fact-matrix.zh-CN.md; the one structural
 * nuance preserved from the legacy chain is that the hidden-selector retry
 * gates on the same sub-50-word condition that armed the hidden retry (the
 * historical code evaluated it once for the pair), while its acceptance is
 * judged against the incumbent as updated by the hidden retry.
 */
function runAttemptPolicy(
	session: ExtractionSession,
	initial: CanonicalAttempt,
	attempts: AttemptSummary[],
	throwIfAborted: (boundary: string) => void
): CanonicalAttempt {
	let result = initial;
	// Word-count snapshot taken when the `hidden` rule was evaluated — the gate
	// the legacy chain shared with the hidden-selector retry. The historical
	// code checked `wordCount < 50` once for the pair, so the hidden-selector
	// retry still fires even when the hidden retry was accepted and lifted the
	// incumbent above the threshold; only the acceptance is judged against the
	// updated incumbent.
	let hiddenGateWordCount: number | null = null;

	for (const rule of ATTEMPT_POLICY_RULES) {
		const incumbentFacts = (): AttemptFacts => {
			const facts = attemptFactsOf(result);
			return {
			wordCount: facts.wordCount,
			contentLength: facts.contentHtml.length,
			schemaWordCount: null,
			hiddenSelector: null
			};
		};

		if (rule.id === 'schema-org') {
			// Schema.org special fallback: trigger on schema text word count,
			// accept unconditionally (element-match retry or sanitized schema text).
			const schemaText = getSchemaText(attemptFactsOf(result).schemaOrgData);
			const schemaWordCount = schemaText ? countHtmlWords(schemaText) : null;
			const facts: AttemptFacts = { ...incumbentFacts(), schemaWordCount };
			if (!shouldAttempt(rule, facts)) continue;
			session._log('Schema.org suggests significantly more content, applying schema fallback');
			const schemaIncumbentWordCount = result.stage.observability.wordCount;
			throwIfAborted(`before attempt '${rule.id}'`);
			result = {
				stage: applySchemaOrgFallback(
					createSchemaOrgFallbackHost(session),
					schemaText,
					result.stage
				),
				schemaOrgData: result.schemaOrgData,
			};
			attempts.push({
				rule: rule.id,
				override: rule.override as Readonly<Record<string, unknown>>,
				accepted: true,
				incumbentWordCount: schemaIncumbentWordCount,
				attemptWordCount: result.stage.observability.wordCount
			});
			continue;
		}

		if (rule.id === 'hidden') {
			const facts = incumbentFacts();
			hiddenGateWordCount = shouldAttempt(rule, facts) ? facts.wordCount : null;
			if (hiddenGateWordCount === null) continue;
			session._log('Still very little content, retrying without hidden-element removal');
		} else if (rule.id === 'hidden-selector') {
			// Executor-resolved selector: the largest hidden subtree, computed on
			// the current working document before the focused retry can trigger.
			// Trigger is judged on the shared-gate snapshot; acceptance (below)
			// is judged on the incumbent as updated by the hidden retry.
			const selector = findLargestHiddenContentSelector(session.doc) ?? null;
			const facts: AttemptFacts = {
				...incumbentFacts(),
				wordCount: hiddenGateWordCount ?? incumbentFacts().wordCount,
				hiddenSelector: hiddenGateWordCount !== null ? selector : null
			};
			if (!shouldAttempt(rule, facts)) continue;
			session._log('Retrying with hidden content selector:', selector);
			throwIfAborted(`before attempt '${rule.id}'`);
			const override: AttemptOptionsOverride & { contentSelector?: string } = {
				...rule.override,
				contentSelector: selector ?? undefined
			};
			const attempt: CanonicalAttempt = {
				stage: session.runAttemptCanonical(override),
				schemaOrgData: result.schemaOrgData,
			};
			const accepted = acceptAttempt(rule, outcomeOf(attemptFactsOf(attempt)), incumbentFacts());
			attempts.push({
				rule: rule.id,
				override: override as Readonly<Record<string, unknown>>,
				accepted,
				incumbentWordCount: result.stage.observability.wordCount,
				attemptWordCount: attempt.stage.observability.wordCount
			});
			if (accepted) {
				session._log('Hidden-selector retry produced better focused content');
				result = attempt;
			}
			continue;
		} else {
			const facts = incumbentFacts();
			if (!shouldAttempt(rule, facts)) continue;
			session._log(
				rule.id === 'partial-selector'
					? 'Initial parse returned very little content, trying again'
					: 'Still very little content, retrying without scoring/partial selectors (possible index page)'
			);
		}

		throwIfAborted(`before attempt '${rule.id}'`);
		const attempt: CanonicalAttempt = {
			stage: session.runAttemptCanonical(rule.override),
			schemaOrgData: result.schemaOrgData,
		};
		const acceptedFacts = incumbentFacts();
		const accepted = acceptAttempt(rule, outcomeOf(attemptFactsOf(attempt)), acceptedFacts);
		attempts.push({
			rule: rule.id,
			override: rule.override as Readonly<Record<string, unknown>>,
			accepted,
			incumbentWordCount: acceptedFacts.wordCount,
			attemptWordCount: attempt.stage.observability.wordCount
		});
		if (accepted) {
			result = attempt;
		}
	}

	return result;
}

/** Project a canonical stage payload without reconstructing DefuddleResponse. */
function projectCanonicalStageToExtraction(
	stage: CanonicalStageExport,
): CanonicalExtractionResult {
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
 * `DefuddleInputError` exactly as the historical facade constructor did.
 */
export function createApplicationExtraction(request: ExtractionRequest<Document>): ApplicationExtraction {
	// URL precedence: an explicitly provided `request.url` overrides
	// `options.url`. An empty string passes through as-is and the session's
	// `normalizeExplicitUrl` treats it as "unspecified" (document/base href
	// resolution takes over), so only a non-empty request URL wins.
	const options: DefuddleOptions = request.url !== undefined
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
		return runAttemptPolicy(session, initial, attempts, checkAborted);
	};

	return {
		extractCanonicalAsync: async (): Promise<CanonicalExtractionResult> => {
			// RFC-6201 Story B (restricted sub-step): the canonical boundary.
			// The in-flight P2 extraction is reused internally, and the single
			// legacy-to-canonical projection happens exactly once here. Abort
			// (cooperative cancellation) becomes the union's `aborted` member;
			// invariant/dependency errors still throw, matching the retained
			// policy for unexpected engine contract violations.
			if (session.options.useAsync !== false) {
				const preferredCanonical = await tryAsyncSourceExtraction(
					createAsyncSourceRecoveryHost(session),
					runPreferredAsyncExtractor,
				);
				if (preferredCanonical) return projectCanonicalStageToExtraction(preferredCanonical);
			}

			let result: CanonicalAttempt;
			try {
				const attempts: AttemptSummary[] = [];
				result = extractCanonicalAttempt(attempts);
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
			if (result.stage.observability.wordCount === 0 && session.options.useAsync !== false) {
				const fallbackCanonical = await tryAsyncSourceExtraction(
					createAsyncSourceRecoveryHost(session),
				runAsyncExtractor
				);
				if (fallbackCanonical) return projectCanonicalStageToExtraction(fallbackCanonical);
			}
			return projectCanonicalStageToExtraction(result.stage);
		},
		get effectiveUrl(): string | undefined {
			return session.effectiveUrl;
		}
	};
}

export type { AttemptRule };
