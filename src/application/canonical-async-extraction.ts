/**
 * RFC-6201 Story B/D: canonical async extraction orchestration as an explicit
 * application helper.
 *
 * The async-first / wordCount-0 fallback sequencing (run the
 * async-preferred source extractor first when async sources are enabled;
 * otherwise run the synchronous canonical attempt chain; when that attempt
 * produced zero words and async sources are enabled, fall back to the generic
 * async extractor runner) used to live inline in the application use case's
 * `extractCanonicalAsync` (src/application/extract.ts, historically the tail
 * of `Defuddle.parse()`). This module owns that sequencing as a pure
 * function over an explicit, minimal host port: the gates themselves are
 * the frozen, DOM-free `SourceFallbackPolicy` evaluators
 * (src/sources/fallback-policy.ts) — this helper contains no inline
 * fallback conditions. The single legacy-to-canonical projection and the
 * cooperative-abort failure mapping stay at the use-case boundary; aborts
 * thrown by the synchronous chain propagate unchanged.
 *
 * No compatibility aliases, no legacy response construction, no session or
 * orchestrator dependency — all effects flow through the injected host.
 */

import type { CanonicalStageExport } from './contracts/canonical-extraction';
import {
	shouldAttemptZeroWordAsyncFallback,
	shouldRunPreferredAsyncSource,
	type SourceFallbackPolicy
} from '../sources/fallback-policy';

/**
 * Minimal explicit host surface the async extraction orchestrator may touch.
 * Implemented by the application use case over the extraction session; the
 * helper performs no other DOM, session, or runner access.
 */
export interface CanonicalAsyncExtractionHost {
	/** The resolved source fallback policy; gates are owned by the policy module. */
	getSourceFallbackPolicy(): SourceFallbackPolicy;
	/**
	 * Run the async-preferred source extractor and build its canonical stage
	 * export; `null` when no applicable extractor or the runner failed.
	 */
	tryPreferredAsyncExtraction(): Promise<CanonicalStageExport | null>;
	/**
	 * Run the synchronous canonical attempt chain (session begin + initial
	 * attempt + retry policy). May throw (including the orchestrator abort
	 * error, which the use-case boundary maps to the `aborted` failure).
	 */
	runSyncCanonicalExtraction(): CanonicalStageExport;
	/**
	 * Run the generic async extractor fallback and build its canonical stage
	 * export; `null` when no applicable extractor or the runner failed.
	 */
	tryAsyncFallbackExtraction(): Promise<CanonicalStageExport | null>;
}

/**
 * Orchestrate one canonical extraction request. Order and gates are exactly
 * the historical inline body — preferred-async first (when enabled), then
 * the synchronous attempt chain, then the zero-word async fallback (when
 * enabled) — with both gates evaluated through the frozen
 * `SourceFallbackPolicy` evaluators.
 */
export async function runCanonicalAsyncExtraction(
	host: CanonicalAsyncExtractionHost
): Promise<CanonicalStageExport> {
	const policy = host.getSourceFallbackPolicy();
	if (shouldRunPreferredAsyncSource(policy)) {
		const preferredCanonical = await host.tryPreferredAsyncExtraction();
		if (preferredCanonical) return preferredCanonical;
	}

	const stage = host.runSyncCanonicalExtraction();

	if (shouldAttemptZeroWordAsyncFallback(policy, stage.observability)) {
		const fallbackCanonical = await host.tryAsyncFallbackExtraction();
		if (fallbackCanonical) return fallbackCanonical;
	}

	return stage;
}
