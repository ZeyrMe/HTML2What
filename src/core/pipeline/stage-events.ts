/**
 * Stage events and error normalization for the successor pipeline (RFC-2203 Story A).
 *
 * Pure value constructors that give every pipeline stage a uniform, frozen event
 * shape (`start`/`success`/`skip`/`failure`/`fallback`) plus a normalized error
 * type that keeps the original `cause` for in-memory diagnostics while every
 * serializable snapshot strips it down to `{code, message, recoverable}`.
 *
 * Module constraints:
 * - Pure: no DOM, no clock, no logger, no host globals, and no imports beyond
 *   the shared `StageName` contract. All returned values are frozen; inputs are
 *   never mutated.
 * - Error snapshots never carry `cause` or arbitrary thrown values, so events
 *   can be logged or persisted without leaking DOM handles, secrets, or full
 *   document bodies.
 * - Serialization is schema-stable: fixed field order, optional fields emitted
 *   only when defined, and no enumerable surprises. `JSON.parse` of the output
 *   always yields a plain snapshot object.
 */

import type { StageName } from './contracts';

/** Closed vocabulary of stage lifecycle event kinds. */
export type StageEventType = 'start' | 'success' | 'skip' | 'failure' | 'fallback';

/** Normalized stage error: `cause` stays in memory but never in snapshots. */
export interface StageError {
	readonly code: string;
	readonly message: string;
	readonly recoverable: boolean;
	/** The original thrown value. Retained by reference, never serialized. */
	readonly cause: unknown;
}

/** Stable, serializable projection of a {@link StageError} without `cause`. */
export interface StageErrorSnapshot {
	readonly code: string;
	readonly message: string;
	readonly recoverable: boolean;
}

/** Immutable record of one observable moment in a stage's lifecycle. */
export interface StageEvent {
	readonly type: StageEventType;
	readonly stage: StageName;
	readonly attemptId: string;
	/** Truncated to {@link MAX_SUMMARY_LENGTH} characters. */
	readonly summary?: string;
	/** Wall-clock duration of the attempt, when it is known. */
	readonly durationMs?: number;
	/** Error snapshot. Only the three stable fields; `cause` is never exposed. */
	readonly error?: StageErrorSnapshot;
}

/** Input accepted by {@link createStageEvent}. */
export interface StageEventInput {
	readonly type: StageEventType;
	readonly stage: StageName;
	readonly attemptId: string;
	readonly summary?: string;
	readonly durationMs?: number;
	readonly error?: StageError;
}

/** Overrides applied by {@link mapStageError} on top of its defaults. */
export interface MapStageErrorOptions {
	readonly code?: string;
	readonly recoverable?: boolean;
}

/** Default error code when the caller does not supply one. */
const DEFAULT_ERROR_CODE = 'stage-failure';

/** Default recoverability flag when the caller does not supply one. */
const DEFAULT_RECOVERABLE = false;

/** Maximum length of an event summary; longer summaries are truncated. */
const MAX_SUMMARY_LENGTH = 160;

/** Message used when a cause carries no readable message at all. */
const UNKNOWN_CAUSE_MESSAGE = 'unknown stage error';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/**
 * Extracts a readable message from any thrown value.
 *
 * Objects (including `Error` instances and cross-realm errors) expose a string
 * `message`; other objects fall back to a constant; primitives use their own
 * stable string form. Never throws.
 */
function describeCause(cause: unknown): string {
	if (isRecord(cause)) {
		const message = cause.message;
		if (typeof message === 'string' && message.length > 0) {
			return message;
		}
		return UNKNOWN_CAUSE_MESSAGE;
	}
	return String(cause);
}

function truncateSummary(summary: string): string {
	return summary.length > MAX_SUMMARY_LENGTH
		? summary.slice(0, MAX_SUMMARY_LENGTH)
		: summary;
}

/**
 * Normalizes any thrown value into a frozen {@link StageError}.
 *
 * The `cause` reference is preserved for upstream diagnostics, but every
 * snapshot taken via {@link serializeStageError} omits it.
 */
export function mapStageError(cause: unknown, options?: MapStageErrorOptions): StageError {
	return Object.freeze({
		code: options?.code ?? DEFAULT_ERROR_CODE,
		message: describeCause(cause),
		recoverable: options?.recoverable ?? DEFAULT_RECOVERABLE,
		cause
	});
}

/**
 * Projects an error onto its three stable fields. Accepts any value that
 * carries those fields (full {@link StageError} or an existing snapshot); the
 * result is frozen and carries no `cause`.
 */
export function serializeStageError(
	error: Pick<StageError, 'code' | 'message' | 'recoverable'>
): StageErrorSnapshot {
	return Object.freeze({
		code: error.code,
		message: error.message,
		recoverable: error.recoverable
	});
}

/**
 * Builds a frozen {@link StageEvent}.
 *
 * `error` is copied into a frozen snapshot so no later mutation of the source
 * {@link StageError} (or its `cause`) can alter the event, and `cause` never
 * reaches the event itself.
 */
export function createStageEvent(input: StageEventInput): StageEvent {
	const event: {
		type: StageEventType;
		stage: StageName;
		attemptId: string;
		summary?: string;
		durationMs?: number;
		error?: StageErrorSnapshot;
	} = {
		type: input.type,
		stage: input.stage,
		attemptId: input.attemptId
	};
	if (input.summary !== undefined) {
		event.summary = truncateSummary(input.summary);
	}
	if (input.durationMs !== undefined) {
		event.durationMs = input.durationMs;
	}
	if (input.error !== undefined) {
		event.error = serializeStageError(input.error);
	}
	return Object.freeze(event);
}

/**
 * Serializes an event to stable JSON.
 *
 * Field order is fixed (`type`, `stage`, `attemptId`, `summary`, `durationMs`,
 * `error`); optional fields are emitted only when defined; errors appear only
 * as `cause`-free snapshots.
 */
export function serializeStageEvent(event: StageEvent): string {
	const payload: {
		type: StageEventType;
		stage: StageName;
		attemptId: string;
		summary?: string;
		durationMs?: number;
		error?: StageErrorSnapshot;
	} = {
		type: event.type,
		stage: event.stage,
		attemptId: event.attemptId
	};
	if (event.summary !== undefined) {
		payload.summary = event.summary;
	}
	if (event.durationMs !== undefined) {
		payload.durationMs = event.durationMs;
	}
	if (event.error !== undefined) {
		payload.error = serializeStageError(event.error);
	}
	return JSON.stringify(payload);
}
