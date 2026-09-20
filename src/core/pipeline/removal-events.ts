/**
 * Removal diagnostic events (RFC-2203 Story C).
 *
 * Contract for the diagnostics that removal functions emit instead of
 * appending to a shared debug array. A removal function reports what it knows
 * (`step`/`reason`/`selector`) plus a bounded summary of the element it is
 * removing; that pair is normalized into one frozen, serializable event.
 *
 * Events never carry DOM nodes, `outerHTML`, attribute URLs, or full text:
 * the two summaries are truncated (`text` ≤ {@link MAX_REMOVAL_TEXT_LENGTH},
 * `path` ≤ {@link MAX_REMOVAL_PATH_LENGTH}) and scrubbed of URL credentials
 * by {@link createRemovalDiagnosticEvent}, so the invariant holds by
 * construction for every snapshot derived from an event.
 *
 * The total number of events is bounded as well: a diagnostics sink records
 * at most {@link MAX_REMOVAL_EVENTS} distinct targets and ignores new targets
 * once the budget is exhausted, so `size` and `snapshot` never exceed it.
 *
 * Module constraints (mirrors `stage-events.ts`):
 * - Pure: no DOM, no clock, no logger, no host globals, and no imports.
 * - Serialization is schema-stable: fixed field order, optional fields
 *   emitted only when defined, and all returned values are frozen.
 */

/** Closed vocabulary of removal pipeline steps that emit diagnostics. */
export type RemovalStep =
	| 'removeHiddenElements'
	| 'removeBySelector'
	| 'scoreAndRemove'
	| 'removeEyebrowLabel'
	| 'removeByContentPattern';

/** What a removal function knows at removal time — everything but the target. */
export interface RemovalRecord {
	readonly step: RemovalStep;
	readonly reason?: string;
	readonly selector?: string;
}

/** Bounded, DOM-free description of the element being removed. */
export interface RemovalTargetSummary {
	readonly path: string;
	readonly text: string;
}

/** Immutable, credential-free record of one element removal. */
export interface RemovalDiagnosticEvent {
	readonly kind: 'removal';
	readonly step: RemovalStep;
	readonly selector?: string;
	readonly reason?: string;
	/** Truncated to {@link MAX_REMOVAL_PATH_LENGTH} characters. */
	readonly path: string;
	/** Truncated to {@link MAX_REMOVAL_TEXT_LENGTH} characters. */
	readonly text: string;
}

/** Maximum length of a removal text summary. */
export const MAX_REMOVAL_TEXT_LENGTH = 160;

/** Maximum length of a removal element path. */
export const MAX_REMOVAL_PATH_LENGTH = 240;

/**
 * Maximum number of distinct removal targets a diagnostics sink records.
 *
 * Bounds the memory and snapshot cost of debug diagnostics on clutter-heavy
 * pages: once this many distinct targets have been recorded, the sink ignores
 * further new targets (repeated records are deduplicated as before). A
 * snapshot can therefore never contain more than this many events.
 */
export const MAX_REMOVAL_EVENTS = 200;

/** Placeholder substituted for URL credentials (`scheme://user:pass@…`). */
export const REDACTED_CREDENTIALS = '[redacted]';

/**
 * URL userinfo pattern: credentials (`user:pass@`, `user@`) after a scheme
 * authority prefix (`https://`, `//`). Matched case-insensitively.
 */
const URL_CREDENTIALS_PATTERN = /((?:[a-zA-Z][a-zA-Z0-9+.-]*:)?\/\/)(?:[^\s/@?#]+(?::[^\s/@?#]*)?)@/g;

/**
 * Replaces URL credentials with {@link REDACTED_CREDENTIALS}.
 *
 * Applied to every event summary before the event is created, so userinfo
 * that leaked into text content, ids, or class names never reaches a default
 * debug or event snapshot. Non-credential text is passed through unchanged.
 */
export function redactUrlCredentials(value: string): string {
	return value.replace(URL_CREDENTIALS_PATTERN, `$1${REDACTED_CREDENTIALS}@`);
}

function truncate(value: string, maxLength: number): string {
	return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/**
 * Builds a frozen {@link RemovalDiagnosticEvent}.
 *
 * Truncation keeps the root-side prefix of `path`, so paths keep their
 * `html > …` anchor even when clipped. Both summaries are redacted before
 * the event exists; nothing derived from the event can reintroduce
 * credentials.
 */
export function createRemovalDiagnosticEvent(
	record: RemovalRecord,
	summary: RemovalTargetSummary
): RemovalDiagnosticEvent {
	const selector = record.selector !== undefined
		? truncate(redactUrlCredentials(record.selector), MAX_REMOVAL_PATH_LENGTH)
		: undefined;
	const reason = record.reason !== undefined
		? truncate(redactUrlCredentials(record.reason), MAX_REMOVAL_TEXT_LENGTH)
		: undefined;
	return Object.freeze({
		kind: 'removal',
		step: record.step,
		...(selector !== undefined ? { selector } : {}),
		...(reason !== undefined ? { reason } : {}),
		path: truncate(redactUrlCredentials(summary.path), MAX_REMOVAL_PATH_LENGTH),
		text: truncate(redactUrlCredentials(summary.text), MAX_REMOVAL_TEXT_LENGTH)
	});
}

/**
 * Serializes an event to stable JSON.
 *
 * Field order is fixed (`kind`, `step`, `selector`, `reason`, `path`, `text`);
 * optional fields are emitted only when defined.
 */
export function serializeRemovalDiagnosticEvent(event: RemovalDiagnosticEvent): string {
	return JSON.stringify({
		kind: event.kind,
		step: event.step,
		...(event.selector !== undefined ? { selector: event.selector } : {}),
		...(event.reason !== undefined ? { reason: event.reason } : {}),
		path: event.path,
		text: event.text
	});
}
