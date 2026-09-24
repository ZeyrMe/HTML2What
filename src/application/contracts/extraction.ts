/**
 * Extraction request/result contracts for the successor engine (RFC-2401 Story A).
 *
 * These types freeze the boundary shapes that the application extraction use
 * case (Story B) will consume. They are intentionally DOM-free: the source
 * document is a generic type parameter injected by the caller's environment
 * adapter (browser / linkedom / JSDOM), so this module carries no dependency
 * on any DOM lib or implementation.
 *
 * Runtime status: the application extraction use case consumes this contract;
 * the public hard-fork API consumes the canonical contract instead. The
 * legacy `ExtractionResult` surface remains only as a transition boundary.
 */

import type { DefuddleOptions, DefuddleResponse } from '../../types';
import type { CanonicalExtractionMetadata } from './canonical-extraction';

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
 * DOM-free facts consumed by retry policy evaluation.
 *
 * This is deliberately narrower than the retained `ExtractionResult`: policy
 * decisions do not depend on legacy response assembly fields such as
 * `content`, `wordCount` or `schemaOrgData` being present on a response
 * object. The application boundary derives these facts from the canonical
 * stage export and the session-owned schema source.
 */
export interface CanonicalAttemptFacts {
	readonly contentHtml: string;
	readonly wordCount: number;
	readonly schemaOrgData: unknown;
	readonly metadata: CanonicalExtractionMetadata;
}

const CANONICAL_ATTEMPT_FACT_FIELDS = new Set([
	'contentHtml',
	'wordCount',
	'schemaOrgData',
	'metadata',
]);

/** Runtime guard for the closed retry-policy fact boundary. */
export function isCanonicalAttemptFacts(value: unknown): value is CanonicalAttemptFacts {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const candidate = value as Record<string, unknown>;
	if (Object.keys(candidate).some((key) => !CANONICAL_ATTEMPT_FACT_FIELDS.has(key))) return false;
	if (typeof candidate.contentHtml !== 'string') return false;
	if (typeof candidate.wordCount !== 'number' || !Number.isFinite(candidate.wordCount)) return false;
	const metadata = candidate.metadata;
	if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return false;
	const metadataRecord = metadata as Record<string, unknown>;
	if (Object.keys(metadataRecord).some((key) => !new Set([
		'title', 'description', 'author', 'published', 'site',
	]).has(key))) return false;
	return ['title', 'description', 'author', 'published', 'site']
		.every((key) => typeof metadataRecord[key] === 'string');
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
