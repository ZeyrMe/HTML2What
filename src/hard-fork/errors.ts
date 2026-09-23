/**
 * RFC-6101 Story A — hard-fork structured error model.
 *
 * Closed set of stable error codes with a shared issue shape. Every
 * expected failure is a structured result value; programming errors
 * (engine contract violations) still throw per the retained RFC-5301
 * error policy. No error exposes a cause, stack or internal path.
 *
 * `LEGACY_INPUT_REJECTED` is the explicit hard-fork rejection code: a
 * caller passing an old `DefuddleResponse`, an old Profile/schema shape or
 * any other pre-fork input gets this code, never a coercion attempt.
 */

/** Closed set of hard-fork error codes. */
export type HardForkErrorCode =
	| 'READ_INPUT_INVALID'
	| 'LEGACY_INPUT_REJECTED'
	| 'SOURCE_OWNERSHIP_CONFLICT'
	| 'READ_FAILED'
	| 'PROFILE_INVALID'
	| 'OPTIONS_INVALID'
	| 'UNSUPPORTED_FORMAT'
	| 'EXPORT_FAILED';

/** Stable enumeration (deterministic order). */
export const HARD_FORK_ERROR_CODES: readonly HardForkErrorCode[] =
	Object.freeze([
		'READ_INPUT_INVALID',
		'LEGACY_INPUT_REJECTED',
		'SOURCE_OWNERSHIP_CONFLICT',
		'READ_FAILED',
		'PROFILE_INVALID',
		'OPTIONS_INVALID',
		'UNSUPPORTED_FORMAT',
		'EXPORT_FAILED',
	]);

export function isHardForkErrorCode(value: unknown): value is HardForkErrorCode {
	return (
		typeof value === 'string' &&
		HARD_FORK_ERROR_CODES.some((code) => code === value)
	);
}

/** One stable, queryable issue attached to a failure. */
export interface HardForkIssue {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

/** The structured error carried by every failure variant. */
export interface HardForkError {
	readonly code: HardForkErrorCode;
	readonly message: string;
	readonly issues: readonly HardForkIssue[];
}

export function createHardForkError(
	code: HardForkErrorCode,
	message: string,
	issues: readonly HardForkIssue[],
): HardForkError {
	return Object.freeze({
		code,
		message,
		issues: Object.freeze(issues.map((issue) => Object.freeze({ ...issue }))),
	});
}

/**
 * Own-property keys that identify a legacy `DefuddleResponse`-shaped (or
 * otherwise pre-fork) input payload. Used for the explicit, fail-closed
 * legacy rejection at both `read` and `exportDocument`.
 */
const LEGACY_RESPONSE_KEYS: readonly string[] = [
	'contentHtml',
	'contentMarkdown',
	'contentSelector',
	'wordCount',
];

const LEGACY_PROFILE_KEYS: readonly string[] = ['schema', 'abiVersion'];

/** Structural legacy-input detection (own enumerable keys only). */
export function looksLikeLegacyInput(value: unknown): boolean {
	if (typeof value !== 'object' || value === null) return false;
	const record = value as Record<string, unknown>;
	for (const key of [...LEGACY_RESPONSE_KEYS, ...LEGACY_PROFILE_KEYS]) {
		if (Object.prototype.hasOwnProperty.call(record, key)) return true;
	}
	return false;
}
