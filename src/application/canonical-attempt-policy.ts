/**
 * RFC-6201 Story B/D: canonical attempt retry-policy executor as an explicit
 * application helper.
 *
 * The legacy attempt/retry/fallback sequencing (partial-selector, hidden,
 * hidden-selector with the historical shared sub-50-word gate, index, and the
 * schema.org special fallback that swaps the working document and re-runs the
 * attempt) used to live inline in the application use case
 * (src/application/extract.ts, historically `Defuddle.parse()`). This module
 * owns that sequencing as a pure function over an explicit, minimal host
 * port: one canonical attempt execution, working-document access for the
 * hidden-selector resolution, the schema.org fallback application, the debug
 * log, and the cooperative-abort boundary. The trigger/acceptance fact matrix
 * and link-density acceptance guard live in the DOM-free core policy
 * (src/core/pipeline/attempt-policy.ts); this helper only executes it.
 *
 * No compatibility aliases, no legacy response construction, no session or
 * orchestrator dependency — all effects flow through the injected host.
 */

import {
	ATTEMPT_POLICY_RULES,
	acceptAttempt,
	shouldAttempt,
	type AttemptFacts,
	type AttemptOptionsOverride
} from '../core/pipeline/attempt-policy';
import { getSchemaText } from '../stages/find/schema';
import { findLargestHiddenContentSelector } from '../stages/find/hidden-content';
import { countHtmlWords } from '../utils';
import type { AttemptSummary, CanonicalAttemptFacts } from './contracts/extraction';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { SchemaOrgFallbackOutcome } from './schema-org-fallback';

/** One evaluated attempt: its canonical stage and the schema.org data it ran against. */
export interface CanonicalAttempt {
	readonly stage: CanonicalStageExport;
	readonly schemaOrgData: unknown;
}

export function attemptFactsOf(attempt: CanonicalAttempt): CanonicalAttemptFacts {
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

function outcomeOf(attempt: CanonicalAttempt) {
	return {
		wordCount: attempt.stage.observability.wordCount,
		contentLength: attempt.stage.contentHtml.length,
		linkDensity: attempt.stage.observability.linkDensity,
	};
}

/**
 * Minimal explicit host surface the retry-policy executor may touch.
 * Implemented by the application use case over the extraction session; the
 * helper performs no other DOM or session access.
 */
export interface CanonicalAttemptPolicyHost {
	/** Run one canonical attempt with the given options override. */
	runCanonicalAttempt(override?: AttemptOptionsOverride): CanonicalStageExport;
	/** The current engine-owned working document (hidden-selector resolution). */
	getWorkingDocument(): Document;
	/**
	 * Apply the schema.org fallback (document swap + sanitized schema re-run)
	 * to the incumbent stage; `schemaText` is the same text the rule
	 * triggered on. Returns the recovery outcome including the override the
	 * retry actually executed, so the summary reports it.
	 */
	applySchemaOrgFallback(
		schemaText: string,
		incumbentStage: CanonicalStageExport
	): SchemaOrgFallbackOutcome;
	/** Debug log port. */
	log(...args: unknown[]): void;
	/** Cooperative cancellation boundary (throws before each triggered attempt). */
	throwIfAborted(boundary: string): void;
}

/**
 * Evaluate the AttemptPolicy rules against the incumbent result and
 * execute the triggered attempts. Trigger/multiplier semantics retain the historical fact matrix; the one structural
 * nuance preserved from the legacy chain is that the hidden-selector retry
 * gates on the same sub-50-word condition that armed the hidden retry (the
 * historical code evaluated it once for the pair), while its acceptance is
 * judged against the incumbent as updated by the hidden retry.
 */
export function runCanonicalAttemptPolicy(
	host: CanonicalAttemptPolicyHost,
	initial: CanonicalAttempt,
	attempts: AttemptSummary[]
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
			linkDensity: result.stage.observability.linkDensity,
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
			host.log('Schema.org suggests significantly more content, applying schema fallback');
			const schemaIncumbentWordCount = result.stage.observability.wordCount;
			host.throwIfAborted(`before attempt '${rule.id}'`);
			const fallback = host.applySchemaOrgFallback(schemaText, result.stage);
			result = {
				stage: fallback.stage,
				schemaOrgData: result.schemaOrgData,
			};
			attempts.push({
				rule: rule.id,
				// The override the recovery actually executed: the planned
				// contentSelector retry when the schema text matched an element,
				// the frozen (empty) rule override for the sanitized-schema-text
				// path.
				override: (fallback.retryOverride ?? rule.override) as Readonly<Record<string, unknown>>,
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
			host.log('Still very little content, retrying without hidden-element removal');
		} else if (rule.id === 'hidden-selector') {
			// Executor-resolved selector: the largest hidden subtree, computed on
			// the current working document before the focused retry can trigger.
			// Trigger is judged on the shared-gate snapshot; acceptance (below)
			// is judged on the incumbent as updated by the hidden retry.
			const selector = findLargestHiddenContentSelector(host.getWorkingDocument()) ?? null;
			const facts: AttemptFacts = {
				...incumbentFacts(),
				wordCount: hiddenGateWordCount ?? incumbentFacts().wordCount,
				hiddenSelector: hiddenGateWordCount !== null ? selector : null
			};
			if (!shouldAttempt(rule, facts)) continue;
			host.log('Retrying with hidden content selector:', selector);
			host.throwIfAborted(`before attempt '${rule.id}'`);
			const override: AttemptOptionsOverride & { contentSelector?: string } = {
				...rule.override,
				contentSelector: selector ?? undefined
			};
			const attempt: CanonicalAttempt = {
				stage: host.runCanonicalAttempt(override),
				schemaOrgData: result.schemaOrgData,
			};
			const accepted = acceptAttempt(rule, outcomeOf(attempt), incumbentFacts());
			attempts.push({
				rule: rule.id,
				override: override as Readonly<Record<string, unknown>>,
				accepted,
				incumbentWordCount: result.stage.observability.wordCount,
				attemptWordCount: attempt.stage.observability.wordCount
			});
			if (accepted) {
				host.log('Hidden-selector retry produced better focused content');
				result = attempt;
			}
			continue;
		} else {
			const facts = incumbentFacts();
			if (!shouldAttempt(rule, facts)) continue;
			host.log(
				rule.id === 'partial-selector'
					? 'Initial parse returned very little content, trying again'
					: 'Still very little content, retrying without scoring/partial selectors (possible index page)'
			);
		}

		host.throwIfAborted(`before attempt '${rule.id}'`);
		const attempt: CanonicalAttempt = {
			stage: host.runCanonicalAttempt(rule.override),
			schemaOrgData: result.schemaOrgData,
		};
		const acceptedFacts = incumbentFacts();
		const accepted = acceptAttempt(rule, outcomeOf(attempt), acceptedFacts);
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
