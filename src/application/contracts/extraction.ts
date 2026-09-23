/**
 * Extraction request/result contracts for the successor engine (RFC-2401 Story A).
 *
 * These types freeze the boundary shapes that the application extraction use
 * case (Story B) will consume. They are intentionally DOM-free: the source
 * document is a generic type parameter injected by the caller's environment
 * adapter (browser / linkedom / JSDOM), so this module carries no dependency
 * on any DOM lib or implementation.
 *
 * Migration status: not wired into any entry point yet. `Defuddle.parse()`
 * still owns the legacy retry chain; switching the entry is Story B.
 */

import type { DefuddleOptions, DefuddleResponse } from '../../types';

/**
 * A read-only extraction request. `document` is the caller's source document;
 * ownership cloning is triggered by the use case, never by contract holders.
 */
export interface ExtractionRequest<TDoc = unknown> {
	/** Read-only source; the working clone is owned by the use case. */
	readonly document: TDoc;
	/** URL of the page being parsed (mirrors `DefuddleOptions.url`). */
	readonly url?: string;
	/** Public extraction options, one-to-one with the current API. */
	readonly options: DefuddleOptions;
	/** Cooperative cancellation; absent means no signal is available. */
	readonly signal?: AbortSignal;
}

/**
 * Summary of one retry attempt evaluated by the AttemptPolicy.
 * Diagnostic-only for now; public exposure is an open RFC-2401 question.
 */
export interface AttemptSummary {
	/** Rule that triggered the attempt (see `AttemptRuleId`). */
	readonly rule: string;
	/** Options override applied for this attempt. */
	readonly override: Readonly<Record<string, unknown>>;
	/** Whether the attempt's result was accepted over the incumbent. */
	readonly accepted: boolean;
	/** Incumbent word count before the attempt was evaluated. */
	readonly incumbentWordCount: number;
	/** Word count produced by the attempt. */
	readonly attemptWordCount: number;
}

/**
 * Extraction result: the public response plus optional migration-period
 * attempt diagnostics. Extra fields are additive and never required.
 */
export interface ExtractionResult extends DefuddleResponse {
	/** Attempt summaries, present when profile/debug machinery runs. */
	readonly attempts?: readonly AttemptSummary[];
}

/**
 * Narrow runtime guard for the structural parts of an ExtractionRequest that
 * can be validated without DOM knowledge: `options` must be a present object
 * and `document` must be provided (any non-undefined value).
 */
export function isValidExtractionRequestShape(value: unknown): value is ExtractionRequest {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as Partial<ExtractionRequest> & { options?: unknown };
	return (
		candidate.document !== undefined &&
		candidate.document !== null &&
		typeof candidate.options === 'object' &&
		candidate.options !== null
	);
}
