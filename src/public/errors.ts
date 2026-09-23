/**
 * RFC-5301 Story A — public API error model.
 *
 * The public `read`/`exportDocument` API never throws for expected
 * failures: every recoverable failure is a structured, frozen result whose
 * `failure` variant carries a `PublicApiError` with a stable closed-set
 * code plus queryable issues (stable code, JSON-pointer-style path into the
 * request, human-readable message). Only programming errors (contract
 * violations inside the engine) throw.
 *
 * Module constraints:
 * - Pure data + factories; DOM-free, no host globals, no engine internals.
 * - Errors never expose `cause`, stack traces, internal module paths or
 *   exception objects — only the closed-set code and re-rooted issues.
 * - All emitted values are deeply frozen.
 */

/**
 * Closed set of stable public API error codes:
 * - `READ_INPUT_INVALID`: the `read` input is not an HTML string or a
 *   `Document`-shaped value (or the options object is malformed).
 * - `READ_FAILED`: the source could not be read/parsed end to end.
 * - `PROFILE_INVALID`: the extracted content failed Profile validation at
 *   the export boundary (RFC-5101 Story B), or an `exportDocument` profile
 *   argument did.
 * - `OPTIONS_INVALID`: the export request's `options` failed closed-set
 *   validation.
 * - `UNSUPPORTED_FORMAT`: the requested format is not in the closed
 *   built-in registry set.
 * - `EXPORT_FAILED`: a registered exporter returned a terminal failure.
 */
export type PublicApiErrorCode =
	| 'READ_INPUT_INVALID'
	| 'READ_FAILED'
	| 'PROFILE_INVALID'
	| 'OPTIONS_INVALID'
	| 'UNSUPPORTED_FORMAT'
	| 'EXPORT_FAILED';

/** Stable enumeration of {@link PublicApiErrorCode} values. */
export const PUBLIC_API_ERROR_CODES: readonly PublicApiErrorCode[] =
	Object.freeze([
		'READ_INPUT_INVALID',
		'READ_FAILED',
		'PROFILE_INVALID',
		'OPTIONS_INVALID',
		'UNSUPPORTED_FORMAT',
		'EXPORT_FAILED',
	]);

/** Runtime guard for the closed error-code set. */
export function isPublicApiErrorCode(
	value: unknown,
): value is PublicApiErrorCode {
	if (typeof value !== 'string') return false;
	for (const code of PUBLIC_API_ERROR_CODES) {
		if (code === value) return true;
	}
	return false;
}

/**
 * One queryable issue: a stable machine-readable code, a request-scoped
 * path (`/profile...`, `/options...`, `/format`, `/input`), and a
 * human-readable message that carries no internal paths or causes.
 */
export interface PublicApiIssue {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

/**
 * The structured public API error. Deliberately carries no `cause`, no
 * stack and no internal provenance: the closed-set `code` plus issues are
 * the whole contract.
 */
export interface PublicApiError {
	readonly code: PublicApiErrorCode;
	readonly message: string;
}

/** Input accepted by {@link createPublicApiError}. */
export interface PublicApiIssueInput {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Create a frozen failure payload (error + frozen, re-frozen issues).
 * Issues are copied entry by entry, so the caller's arrays are never
 * aliased. Non-object or empty issue lists yield an empty frozen array.
 */
export function createPublicApiFailure(
	code: PublicApiErrorCode,
	message: string,
	issues?: readonly PublicApiIssueInput[],
): { readonly error: PublicApiError; readonly issues: readonly PublicApiIssue[] } {
	const frozenIssues: PublicApiIssue[] = [];
	for (const issue of issues ?? []) {
		if (!isPlainObject(issue)) continue;
		const issueCode = typeof issue.code === 'string' ? issue.code : '';
		const path = typeof issue.path === 'string' ? issue.path : '';
		const issueMessage =
			typeof issue.message === 'string' ? issue.message : '';
		frozenIssues.push(
			Object.freeze({
				code: issueCode,
				path,
				message: issueMessage,
			}),
		);
	}
	return Object.freeze({
		error: Object.freeze({ code, message }),
		issues: Object.freeze(frozenIssues),
	});
}

/** Create the stable failure returned when an HTML source cannot be parsed. */
export function createReadFailedFailure(): {
	readonly error: PublicApiError;
	readonly issues: readonly PublicApiIssue[];
} {
	return createPublicApiFailure('READ_FAILED', 'the input could not be read', [
		{ code: 'read-failed', path: '/input', message: 'the input could not be read' },
	]);
}
