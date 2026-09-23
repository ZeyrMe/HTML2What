/**
 * Application extraction use case (RFC-2401 Story B).
 *
 * The single production runtime owner between the public `Defuddle` facade
 * (src/defuddle.ts) and the unique five-stage orchestrator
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
 * 5. assembles the `ExtractionResult`.
 *
 * Dependency direction (RFC-2401): facade -> this module -> core orchestrator
 * -> stage ports. This module never imports the facade, and the facade never
 * imports stage/handler/extractor/markdown implementations.
 */

import type { DefuddleResponse, DefuddleOptions } from '../types';
import {
	runAsyncExtractor,
	runPreferredAsyncExtractor
} from '../sources/extractor-runtime';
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
	ExtractionRequest,
	ExtractionResult
} from './contracts/extraction';
import type {
	CanonicalExtractionDiagnostic,
	CanonicalExtractionResult,
	CanonicalExtractionSuccess,
	CanonicalStageExport,
} from './contracts/canonical-extraction';
import { getDiagnosticDefinition } from '../diagnostics/catalog';
import { ExtractionSession } from './extraction-session';

/**
 * Public handle returned by `createApplicationExtraction`. The facade holds
 * one handle per Defuddle instance and delegates its public methods here.
 */
export interface ApplicationExtraction {
	/** Synchronous extraction: preparation + policy-driven attempts. */
	extract(): ExtractionResult;
	/** Async extraction: preferred async extractors, sync extraction, async fallback. */
	extractAsync(): Promise<ExtractionResult>;
	/**
	 * Async extraction expressed in the canonical contract (RFC-6201
	 * Story B). Returns the canonical success/failure union; the legacy
	 * `DefuddleResponse` type never crosses this boundary.
	 */
	extractCanonicalAsync(): Promise<CanonicalExtractionResult>;
	/** Fetch only async variables (e.g. transcript) without re-parsing. */
	fetchAsyncVariables(): Promise<{ [key: string]: string } | null>;
	/** Effective page URL resolved by the processing context. */
	readonly effectiveUrl: string | undefined;
}

/** Throw `OrchestratorAbortError` when the request's signal is already aborted. */
function throwIfAborted(signal: AbortSignal | undefined, boundary: string): void {
	if (signal?.aborted) {
		throw new OrchestratorAbortError(`extraction aborted ${boundary}`);
	}
}

function attemptFactsOf(response: ExtractionResult): CanonicalAttemptFacts {
	return {
		contentHtml: response.content,
		wordCount: response.wordCount,
		schemaOrgData: response.schemaOrgData,
		metadata: {
			title: response.title,
			description: response.description,
			author: response.author,
			published: response.published,
			site: response.site,
		},
	};
}

function outcomeOf(facts: CanonicalAttemptFacts): { wordCount: number; contentLength: number } {
	return { wordCount: facts.wordCount, contentLength: facts.contentHtml.length };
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
	initial: DefuddleResponse,
	attempts: AttemptSummary[],
	throwIfAborted: (boundary: string) => void
): DefuddleResponse {
	let result: DefuddleResponse = initial;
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
			const schemaText = session._getSchemaText(attemptFactsOf(result).schemaOrgData);
			const schemaWordCount = schemaText ? session.countHtmlWords(schemaText) : null;
			const facts: AttemptFacts = { ...incumbentFacts(), schemaWordCount };
			if (!shouldAttempt(rule, facts)) continue;
			session._log('Schema.org suggests significantly more content, applying schema fallback');
			const schemaIncumbentWordCount = result.wordCount;
			throwIfAborted(`before attempt '${rule.id}'`);
			result = session.applySchemaOrgFallback(schemaText, result);
			attempts.push({
				rule: rule.id,
				override: rule.override as Readonly<Record<string, unknown>>,
				accepted: true,
				incumbentWordCount: schemaIncumbentWordCount,
				attemptWordCount: result.wordCount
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
			const selector = session.findLargestHiddenContentSelector() ?? null;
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
			const attempt = session.runAttempt(override);
				const accepted = acceptAttempt(rule, outcomeOf(attemptFactsOf(attempt)), incumbentFacts());
			attempts.push({
				rule: rule.id,
				override: override as Readonly<Record<string, unknown>>,
				accepted,
				incumbentWordCount: result.wordCount,
				attemptWordCount: attempt.wordCount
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
		const attempt = session.runAttempt(rule.override);
		const acceptedFacts = incumbentFacts();
			const accepted = acceptAttempt(rule, outcomeOf(attemptFactsOf(attempt)), acceptedFacts);
		attempts.push({
			rule: rule.id,
			override: rule.override as Readonly<Record<string, unknown>>,
			accepted,
			incumbentWordCount: acceptedFacts.wordCount,
			attemptWordCount: attempt.wordCount
		});
		if (accepted) {
			result = attempt;
		}
	}

	return result;
}

/**
 * Legacy-to-canonical projection (RFC-6201 Story B, boundary-only).
 *
 * The in-flight P2 pipeline still assembles a legacy `DefuddleResponse`.
 * This is the single, explicitly marked place where that legacy shape is
 * translated into the canonical extraction contract returned by
 * `extractCanonicalAsync`. Canonical consumers (the hard-fork `read`, later
 * the five-stage orchestrator) never see `DefuddleResponse`, and the
 * canonical contract module does not import it. When the pipeline is
 * replaced by later RFC-6201 stories this projection is removed and the
 * new pipeline produces the canonical result directly.
 *
 * Field mapping (deliberately one-to-one with the legacy response):
 * - `content`            -> `contentHtml`
 * - `title/description/  -> `metadata` (all five keys, always present)
 *   author/published/site`
 * - `extractorType`      -> `extractorType` (only when non-empty)
 * - `variables`          -> `variables` (only when present)
 * - `debug.diagnostics`  -> `diagnostics` (projected to code/path/message
 *                           with the same path convention the hard-fork
 *                           `read` used; only when non-empty)
 * - `parseTime`          -> `timing.parseMs` (only when numeric)
 *
 * Fail-closed: a legacy result without a string content payload becomes
 * the `invalid-result` failure instead of leaking a malformed shape past
 * the boundary.
 */
function projectLegacyExtractionToCanonical(
	result: ExtractionResult,
): CanonicalExtractionResult {
	if (typeof result.content !== 'string') {
		return Object.freeze({
			status: 'failure',
			code: 'invalid-result',
			message: 'extraction result is missing its content payload',
		});
	}

	// Project debug diagnostics into the canonical code/path/message shape,
	// preserving the exact path convention the hard-fork `read` applied.
	const diagnostics: CanonicalExtractionDiagnostic[] = [];
	for (const record of result.debug?.diagnostics ?? []) {
		diagnostics.push(
			Object.freeze({
				code: record.code,
				path:
					record.location?.kind === 'profile-path'
						? record.location.value
						: `/diagnostics/${record.stage}`,
				message:
					getDiagnosticDefinition(record.code)?.message ?? record.code,
			}),
		);
	}

	const success: CanonicalExtractionSuccess = {
		status: 'success',
		contentHtml: result.content,
		metadata: Object.freeze({
			title: result.title,
			description: result.description,
			author: result.author,
			published: result.published,
			site: result.site,
		}),
		...(typeof result.extractorType === 'string' && result.extractorType !== ''
			? { extractorType: result.extractorType }
			: {}),
		...(result.variables !== undefined
			? { variables: Object.freeze({ ...result.variables }) }
			: {}),
		...(diagnostics.length > 0
			? { diagnostics: Object.freeze(diagnostics) }
			: {}),
		...(typeof result.parseTime === 'number'
			? { timing: Object.freeze({ parseMs: result.parseTime }) }
			: {}),
	};
	return Object.freeze(success);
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

/** Whether attempt summaries should be attached to the result (migration period). */
function wantsAttemptSummaries(options: DefuddleOptions): boolean {
	return options.debug === true || options.profile === true;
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

	const extract = (): ExtractionResult => {
		// Cooperative cancellation: refuse to start before the ownership
		// clone (begin()) or any attempt when the caller already aborted.
		checkAborted('before synchronous extraction');
		session.begin();

		checkAborted(`before initial attempt`);
		const initial = session.runAttempt();
		const attempts: AttemptSummary[] = [];
		const result = runAttemptPolicy(session, initial, attempts, checkAborted);
		return wantsAttemptSummaries(session.options)
			? { ...result, attempts: [...attempts] }
			: result;
	};

	const extractAsync = async (): Promise<ExtractionResult> => {
		checkAborted('before async extraction');
		if (session.options.useAsync !== false) {
			const asyncResult = await session.tryAsyncSourceExtractor(
				runPreferredAsyncExtractor
			);
			if (asyncResult) return asyncResult;
		}

		const result = extract();

		if (result.wordCount > 0 || session.options.useAsync === false) {
			return result;
		}

		return (await session.tryAsyncSourceExtractor(
			runAsyncExtractor
		)) ?? result;
	};

	return {
		extract,
		extractAsync,
		extractCanonicalAsync: async (): Promise<CanonicalExtractionResult> => {
			// RFC-6201 Story B (restricted sub-step): the canonical boundary.
			// The in-flight P2 extraction is reused internally, and the single
			// legacy-to-canonical projection happens exactly once here. Abort
			// (cooperative cancellation) becomes the union's `aborted` member;
			// invariant/dependency errors still throw, matching the retained
			// policy for unexpected engine contract violations.
			if (session.options.useAsync !== false) {
				const preferredCanonical = await session.tryAsyncSourceExtractorCanonical(
					runPreferredAsyncExtractor,
				);
				if (preferredCanonical) return projectCanonicalStageToExtraction(preferredCanonical);
			}

			let result: ExtractionResult;
			try {
				result = await extractAsync();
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
			if (result.wordCount === 0 && session.options.useAsync !== false) {
				const fallbackCanonical = await session.tryAsyncSourceExtractorCanonical(runAsyncExtractor);
				if (fallbackCanonical) return projectCanonicalStageToExtraction(fallbackCanonical);
			}
			return projectLegacyExtractionToCanonical(result);
		},
		fetchAsyncVariables: () => {
			checkAborted('before fetching async variables');
			return session.fetchAsyncVariables();
		},
		get effectiveUrl(): string | undefined {
			return session.effectiveUrl;
		}
	};
}

export type { AttemptRule };
