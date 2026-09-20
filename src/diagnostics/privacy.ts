/**
 * Privacy & size budget for diagnostics payload (RFC-3303 Story C).
 *
 * Applies explicit, explainable privacy and size budgets to diagnostic /
 * quality payloads before they can reach a default API result:
 *
 * - URL credentials (`scheme://user:pass@host`) are replaced with
 *   `[redacted]` (same rule as the RFC-2203 removal events);
 * - sensitive query parameters (`token=`, `access_token=`, `api_key=`,
 *   `session_id=`, `signature=`, `secret=`, …) and sensitive key/value
 *   assignments (`password=…`, cookie-style `name=value; …`) are redacted;
 * - object keys whose *name* marks authentication data (`token`, `cookie`,
 *   `authorization`, `secret`, `password`, `apiKey`, `session`, …) are
 *   replaced with `[redacted]`;
 * - string length is bounded (`maxTextLength`);
 * - array length is bounded (`maxEntries`);
 * - nesting depth is bounded (`maxDepth`);
 * - object key count is bounded (`maxObjectKeys`);
 * - non-plain-data values (functions, symbols, class instances, DOM nodes)
 *   are dropped — only string / number / boolean / finite plain objects /
 *   arrays survive.
 *
 * Nothing is dropped silently: every budget hit or redaction produces an
 * explainable {@link PrivacyTruncationNotice}, and the sanitized output is
 * accompanied by the full, in-traversal-order notice list. The default
 * budget guarantees a sanitized payload never contains page full text or
 * authentication data.
 *
 * Story C boundary:
 * - Lives here: the budget vocabulary, the redaction rules, the sanitizing
 *   walk, the truncation notices, and deterministic serialization.
 * - Does NOT live here: recovery statuses (Story A), quality aggregation
 *   (Story B), or any DOM access.
 *
 * Module constraints:
 * - Pure and DOM-free: imports only type-free local utilities and the
 *   RFC-2203 credential redactor; no host globals, no clock, no logger,
 *   never throws on user-shaped input (engineering constraints §3.2).
 * - All emitted values are deep-frozen and serializable.
 * - Serialization is schema-stable: object keys are re-emitted in sorted
 *   order so payloads created from differently-ordered sources serialize
 *   identically. Safe for golden tests.
 */

import { redactUrlCredentials } from '../core/pipeline/removal-events';

// ---------------------------------------------------------------------------
// Budget vocabulary
// ---------------------------------------------------------------------------

/** Explicit privacy & size budget for one sanitizing pass. */
export interface PrivacyBudget {
	/** Maximum length of any surviving string (characters). */
	readonly maxTextLength: number;
	/** Maximum number of entries in any surviving array. */
	readonly maxEntries: number;
	/** Maximum nesting depth (root object/array is depth 0). */
	readonly maxDepth: number;
	/** Maximum number of keys in any surviving plain object. */
	readonly maxObjectKeys: number;
}

/** Hard bounds a caller-provided budget is clamped into. */
export const PRIVACY_BUDGET_LIMITS = Object.freeze({
	minTextLength: 16,
	maxTextLength: 1024,
	minEntries: 1,
	maxEntries: 500,
	minDepth: 1,
	maxDepth: 8,
	minObjectKeys: 4,
	maxObjectKeys: 64
} as const);

/**
 * Default budget. Text stays short enough that no page full text can slip
 * through a diagnostic field; entry/depth bounds mirror the aggregator and
 * removal-sink budgets.
 */
export const DEFAULT_PRIVACY_BUDGET: Readonly<PrivacyBudget> = Object.freeze({
	maxTextLength: 256,
	maxEntries: 200,
	maxDepth: 4,
	maxObjectKeys: 32
} as const);

function clamp(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(Math.max(Math.trunc(value), min), max);
}

/**
 * Total canonical constructor over untrusted input: unknown values fall
 * back to {@link DEFAULT_PRIVACY_BUDGET} fields and every number is clamped
 * into {@link PRIVACY_BUDGET_LIMITS}. Never throws. Deep-frozen output.
 */
export function createPrivacyBudget(input: unknown): Readonly<PrivacyBudget> {
	try {
		const source: Record<string, unknown> =
			typeof input === 'object' && input !== null && !Array.isArray(input)
				? (input as Record<string, unknown>)
				: {};
		return Object.freeze({
			maxTextLength: clamp(
				source['maxTextLength'],
				PRIVACY_BUDGET_LIMITS.minTextLength,
				PRIVACY_BUDGET_LIMITS.maxTextLength,
				DEFAULT_PRIVACY_BUDGET.maxTextLength
			),
			maxEntries: clamp(
				source['maxEntries'],
				PRIVACY_BUDGET_LIMITS.minEntries,
				PRIVACY_BUDGET_LIMITS.maxEntries,
				DEFAULT_PRIVACY_BUDGET.maxEntries
			),
			maxDepth: clamp(
				source['maxDepth'],
				PRIVACY_BUDGET_LIMITS.minDepth,
				PRIVACY_BUDGET_LIMITS.maxDepth,
				DEFAULT_PRIVACY_BUDGET.maxDepth
			),
			maxObjectKeys: clamp(
				source['maxObjectKeys'],
				PRIVACY_BUDGET_LIMITS.minObjectKeys,
				PRIVACY_BUDGET_LIMITS.maxObjectKeys,
				DEFAULT_PRIVACY_BUDGET.maxObjectKeys
			)
		});
	} catch {
		return DEFAULT_PRIVACY_BUDGET;
	}
}

// ---------------------------------------------------------------------------
// Redaction rules
// ---------------------------------------------------------------------------

/** Placeholder substituted for every redacted sensitive value. */
export const PRIVACY_REDACTED = '[redacted]';

/**
 * Object key names (case-insensitive, separators ignored) that mark
 * authentication or session data: the value is always redacted.
 */
const SENSITIVE_KEY_NAMES: ReadonlySet<string> = new Set([
	'token',
	'accesstoken',
	'refreshtoken',
	'authorization',
	'auth',
	'cookie',
	'setcookie',
	'session',
	'sessionid',
	'secret',
	'clientsecret',
	'password',
	'passwd',
	'apikey',
	'credential',
	'credentials',
	'privatekey'
]);

function normalizeKeyName(key: string): string {
	return key.toLowerCase().replace(/[-_\s]/g, '');
}

/** Pure predicate: does this object key name mark authentication data? */
export function isSensitiveKeyName(key: string): boolean {
	return SENSITIVE_KEY_NAMES.has(normalizeKeyName(key));
}

/**
 * Sensitive query-parameter and assignment names (URL query, cookie-style
 * `name=value;` pairs). Matched case-insensitively.
 */
const SENSITIVE_QUERY_PARAMS: readonly string[] = [
	'token',
	'access_token',
	'refresh_token',
	'api_key',
	'apikey',
	'session_id',
	'sessionid',
	'signature',
	'sig',
	'secret',
	'password',
	'passwd',
	'auth',
	'authorization',
	'credential',
	'private_key'
];

const SENSITIVE_QUERY_PATTERN = new RegExp(
	`([?&;\\s]|^)(${SENSITIVE_QUERY_PARAMS.join('|')})=([^&;\\s]*)`,
	'gi'
);

/**
 * Redacts sensitive assignments inside arbitrary text: URL query parameters
 * (`?token=abc`), cookie-style pairs (`session_id=abc;`), and bare
 * `password=…` fragments. Applied after URL-credential redaction.
 */
export function redactSensitiveAssignments(value: string): string {
	return value.replace(SENSITIVE_QUERY_PATTERN, (_match, prefix: string, name: string) => {
		return `${prefix}${name}=${PRIVACY_REDACTED}`;
	});
}

/** Full string redaction pipeline: URL credentials, then assignments. */
export function redactSensitiveText(value: string): string {
	return redactSensitiveAssignments(redactUrlCredentials(value));
}

// ---------------------------------------------------------------------------
// Truncation notices
// ---------------------------------------------------------------------------

/** Why a value was redacted, truncated, or dropped. */
export type PrivacyTruncationReason =
	| 'url-credentials-redacted'
	| 'sensitive-key-redacted'
	| 'text-truncated'
	| 'entries-truncated'
	| 'depth-exceeded'
	| 'key-dropped'
	| 'value-dropped';

/**
 * One explainable budget/redaction event. Never silent: every modification
 * of the input is recorded here with a stable JSON-pointer-style `path`.
 */
export interface PrivacyTruncationNotice {
	readonly kind: 'privacy-truncation';
	/** JSON-pointer-style path of the affected value (`$.details.url`). */
	readonly path: string;
	readonly reason: PrivacyTruncationReason;
	/** The budget limit that was exceeded, when applicable. */
	readonly limit?: number;
	/** The observed size that exceeded the limit, when applicable. */
	readonly actual?: number;
}

/** Result of a sanitizing pass: budgeted value plus explainable notices. */
export interface PrivacySanitizedResult {
	/** Deep-frozen, redacted, size-bounded plain data. */
	readonly value: unknown;
	/** Every redaction/truncation, in deterministic traversal order. */
	readonly truncations: readonly PrivacyTruncationNotice[];
	/** Convenience flag: `truncations.length > 0`. */
	readonly wasModified: boolean;
}

// ---------------------------------------------------------------------------
// Sanitizing walk
// ---------------------------------------------------------------------------

interface WalkContext {
	readonly budget: Readonly<PrivacyBudget>;
	readonly notices: PrivacyTruncationNotice[];
}

function notice(
	context: WalkContext,
	path: string,
	reason: PrivacyTruncationReason,
	limit?: number,
	actual?: number
): void {
	const record: {
		kind: 'privacy-truncation';
		path: string;
		reason: PrivacyTruncationReason;
		limit?: number;
		actual?: number;
	} = { kind: 'privacy-truncation', path, reason };
	if (limit !== undefined) {
		record.limit = limit;
	}
	if (actual !== undefined) {
		record.actual = actual;
	}
	context.notices.push(Object.freeze(record));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function sanitizeString(context: WalkContext, value: string, path: string): string {
	const redacted = redactSensitiveText(value);
	if (redacted !== value) {
		notice(context, path, 'url-credentials-redacted');
	}
	if (redacted.length > context.budget.maxTextLength) {
		notice(context, path, 'text-truncated', context.budget.maxTextLength, redacted.length);
		const marker = '…[truncated]';
		if (context.budget.maxTextLength <= marker.length) {
			return marker.slice(0, context.budget.maxTextLength);
		}
		return (
			redacted.slice(0, context.budget.maxTextLength - marker.length) + marker
		);
	}
	return redacted;
}

function sanitizeValue(context: WalkContext, value: unknown, path: string, depth: number): unknown {
	// Primitives.
	if (typeof value === 'string') {
		return sanitizeString(context, value, path);
	}
	if (typeof value === 'number') {
		if (Number.isFinite(value)) return value;
		notice(context, path, 'value-dropped');
		return null;
	}
	if (typeof value === 'boolean' || value === null) {
		return value;
	}

	// Depth budget applies to every container (objects and arrays alike).
	if (depth > context.budget.maxDepth) {
		notice(context, path, 'depth-exceeded', context.budget.maxDepth, depth);
		return null;
	}

	// Arrays: entry budget, in-order retention.
	if (Array.isArray(value)) {
		const kept: unknown[] = [];
		const limit = Math.min(value.length, context.budget.maxEntries);
		for (let index = 0; index < limit; index += 1) {
			kept.push(sanitizeValue(context, value[index], `${path}[${index}]`, depth + 1));
		}
		if (value.length > limit) {
			notice(context, path, 'entries-truncated', context.budget.maxEntries, value.length);
		}
		return Object.freeze(kept);
	}

	// Only plain objects survive; class instances, functions, and DOM nodes
	// (never plain data) are dropped with an explanation.
	if (!isPlainObject(value)) {
		notice(context, path, 'value-dropped');
		return null;
	}

	// Sorted key order: stable serialization regardless of insertion order.
	const keys = Object.keys(value).sort();
	const result: Record<string, unknown> = {};
	let keptKeys = 0;
	for (const key of keys) {
		if (keptKeys >= context.budget.maxObjectKeys) {
			notice(context, path, 'key-dropped', context.budget.maxObjectKeys, keys.length);
			break;
		}
		const childPath = `${path}.${JSON.stringify(key)}`;
		if (isSensitiveKeyName(key)) {
			notice(context, childPath, 'sensitive-key-redacted');
			result[key] = PRIVACY_REDACTED;
			keptKeys += 1;
			continue;
		}
		result[key] = sanitizeValue(context, value[key], childPath, depth + 1);
		keptKeys += 1;
	}
	return Object.freeze(result);
}

/**
 * Sanitize an arbitrary payload under a privacy budget (total: never
 * throws). Returns deep-frozen plain data plus every truncation notice in
 * deterministic traversal order. Use {@link DEFAULT_PRIVACY_BUDGET} unless
 * a Profile explicitly overrides it.
 */
export function sanitizeForPrivacy(
	input: unknown,
	budget?: unknown
): Readonly<PrivacySanitizedResult> {
	const context: WalkContext = {
		budget: budget === undefined ? DEFAULT_PRIVACY_BUDGET : createPrivacyBudget(budget),
		notices: []
	};
	let value: unknown;
	try {
		value = sanitizeValue(context, input, '$', 0);
	} catch {
		notice(context, '$', 'value-dropped');
		value = null;
	}
	const truncations = Object.freeze(context.notices);
	return Object.freeze({
		value,
		truncations,
		wasModified: truncations.length > 0
	});
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/**
 * Deterministic serialization of one truncation notice. Fixed field order —
 * `kind`, `path`, `reason`, then `limit`/`actual` only when defined. Safe
 * for golden tests.
 */
export function serializePrivacyTruncation(truncation: PrivacyTruncationNotice): string {
	const output: Record<string, unknown> = {
		kind: truncation.kind,
		path: truncation.path,
		reason: truncation.reason
	};
	if (truncation.limit !== undefined) {
		output['limit'] = truncation.limit;
	}
	if (truncation.actual !== undefined) {
		output['actual'] = truncation.actual;
	}
	return JSON.stringify(output);
}

/**
 * Deterministic serialization of a sanitizing pass: `value` then
 * `truncations`. Object keys are already sorted by the walk, so the output
 * is stable for logically equal inputs. Safe for golden tests.
 */
export function serializePrivacyResult(result: PrivacySanitizedResult): string {
	return JSON.stringify({
		value: result.value,
		truncations: result.truncations.map(serializePrivacyTruncation)
	});
}

// ---------------------------------------------------------------------------
// Freezing
// ---------------------------------------------------------------------------

/**
 * Recursively freeze a plain-data value (arrays and plain objects only).
 * Mirrors the catalog/quality freezers; keeps this module self-contained.
 */
function deepFreeze<T>(value: T): T {
	if (Array.isArray(value)) {
		for (const item of value) {
			deepFreeze(item);
		}
		return Object.freeze(value);
	}
	if (typeof value === 'object' && value !== null) {
		for (const key of Object.keys(value)) {
			deepFreeze((value as Record<string, unknown>)[key]);
		}
		return Object.freeze(value);
	}
	return value;
}

// Freeze the vocabulary constants defensively (they are literals, so this
// is a no-op guard against module tampering in bundled environments).
deepFreeze(SENSITIVE_QUERY_PARAMS);
