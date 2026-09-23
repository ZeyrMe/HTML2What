/**
 * Application extraction use case (RFC-2401 Story B).
 *
 * The single production runtime owner between the public `Defuddle` facade
 * (src/defuddle.ts) and the unique five-stage orchestrator
 * (src/core/pipeline/orchestrator.ts). It:
 *
 * 1. consumes an `ExtractionRequest` (RFC-2401 Story A contract);
 * 2. performs preparation (RFC-2103) and the context/ownership clone
 *    (RFC-2101/2102) through the legacy extraction session;
 * 3. evaluates the frozen legacy retry fact matrix as `AttemptPolicy` rules
 *    (`src/core/pipeline/attempt-policy.ts`) — no retry or fallback decision
 *    lives in the facade or in stage functions;
 * 4. invokes the unique orchestrator once per attempt, each on an independent
 *    working clone, via the stage adapters in src/stages/legacy/ports.ts;
 * 5. assembles the `ExtractionResult`.
 *
 * Dependency direction (RFC-2401): facade -> this module -> core orchestrator
 * -> stage ports. This module never imports the facade, and the facade never
 * imports stage/handler/extractor/markdown implementations.
 */

import type { DefuddleResponse, DefuddleOptions } from '../types';
import {
	runAsyncLegacyExtractor,
	runPreferredAsyncLegacyExtractor
} from '../sources/legacy-extractor-runtime';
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
	ExtractionRequest,
	ExtractionResult
} from './contracts/extraction';
import { LegacyExtractionSession } from './legacy-session';

/**
 * Public handle returned by `createApplicationExtraction`. The facade holds
 * one handle per Defuddle instance and delegates its public methods here.
 */
export interface ApplicationExtraction {
	/** Synchronous extraction: preparation + policy-driven attempts. */
	extract(): ExtractionResult;
	/** Async extraction: preferred async extractors, sync extraction, async fallback. */
	extractAsync(): Promise<ExtractionResult>;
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

function outcomeOf(response: DefuddleResponse): { wordCount: number; contentLength: number } {
	return { wordCount: response.wordCount, contentLength: response.content.length };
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
	session: LegacyExtractionSession,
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
		const incumbentFacts = (): AttemptFacts => ({
			wordCount: result.wordCount,
			contentLength: result.content.length,
			schemaWordCount: null,
			hiddenSelector: null
		});

		if (rule.id === 'schema-org') {
			// Schema.org special fallback: trigger on schema text word count,
			// accept unconditionally (element-match retry or sanitized schema text).
			const schemaText = session._getSchemaText(result.schemaOrgData);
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
			const accepted = acceptAttempt(rule, outcomeOf(attempt), incumbentFacts());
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
		const accepted = acceptAttempt(rule, outcomeOf(attempt), acceptedFacts);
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
	const session = new LegacyExtractionSession(request.document, options);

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

	return {
		extract,
		extractAsync: async () => {
			checkAborted('before async extraction');
			if (session.options.useAsync !== false) {
				const asyncResult = await session.tryAsyncSourceExtractor(
					runPreferredAsyncLegacyExtractor
				);
				if (asyncResult) return asyncResult;
			}

			const result = extract();

			if (result.wordCount > 0 || session.options.useAsync === false) {
				return result;
			}

			return (await session.tryAsyncSourceExtractor(
				runAsyncLegacyExtractor
			)) ?? result;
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

/** Re-exported for entry-point tests that need to reach the session factory. */
export { LegacyExtractionSession };

export type { AttemptRule };
