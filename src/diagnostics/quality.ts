/**
 * Recovery outcome semantics (RFC-3303 Story A).
 *
 * Defines the pure-data semantics of one semantic recovery attempt:
 * `exact` (trusted semantics read directly), `reconstructed` (deterministic
 * recovery from multiple pieces of evidence), `failed` (the target semantics
 * existed but recovery did not succeed), and `absence` (not attempted or not
 * applicable — never disguised as `exact`).
 *
 * What lives here (Story A):
 * - the closed status vocabulary: `RecoveryStatus` is re-exported from the
 *   RFC-3302 provenance model so it has exactly one source of truth, widened
 *   here with the orthogonal `absence` marker (`RecoveryOutcomeStatus`);
 * - a total, canonical constructor over `unknown` input with closed-field
 *   validation, deep-frozen plain-data outputs, and stable serialization;
 * - a required diagnostic link on `failed` outcomes, validated against the
 *   RFC-3301 catalog's closed `details` schema, so a failure is always
 *   explainable while carrying no page full text, no DOM nodes, no stacks,
 *   and no credentials (URL userinfo and sensitive query parameters are
 *   redacted before validation);
 * - an explicit runtime rejection of a fuzzy numeric `confidence` field: a
 *   recovery status is a small closed vocabulary, never a 0–1 number
 *   (RFC-3303 explicitly rejects reusing number confidence as status).
 *
 * What deliberately does NOT live here (Story B/C boundaries):
 * - aggregation of outcomes by behavior/handler/stage (Story B);
 * - document-level quality summaries or scores;
 * - global privacy/size budgets and truncation diagnostics (Story C).
 *
 * Module constraints:
 * - Pure and DOM-free: imports only the catalog and type-only provenance
 *   vocabulary; no host globals, no clock, no logger, never throws on
 *   user-shaped input (engineering constraints §3.2).
 * - All emitted values are deep-frozen and serializable.
 * - Serialization is schema-stable: fixed field order, optional fields
 *   emitted only when defined, `details` keys in catalog schema order.
 *   Safe for golden tests.
 */

import {
	getDiagnosticDefinition,
	validateDiagnosticDetails,
	type DiagnosticCode,
	type DiagnosticDetails
} from './catalog';
import type { RecoveryStatus } from './provenance';
import { redactUrlCredentials } from '../core/pipeline/removal-events';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Recovery attempt statuses. Re-exported from the provenance model
 * (RFC-3302) — the single source of truth. Deliberately a small closed
 * vocabulary; a numeric `confidence` is NOT representable as a status.
 */
export type { RecoveryStatus };

/** Closed set of recovery attempt statuses. */
export const RECOVERY_STATUSES: readonly RecoveryStatus[] = Object.freeze([
	'exact',
	'reconstructed',
	'failed'
]);

const RECOVERY_STATUS_SET = new Set<string>(RECOVERY_STATUSES);

/** Pure predicate over untrusted values. */
export function isRecoveryStatus(value: unknown): value is RecoveryStatus {
	return typeof value === 'string' && RECOVERY_STATUS_SET.has(value);
}

/**
 * Why no recovery was attempted / applies. `absence` is expressed with an
 * explicit reason, never by omitting the outcome or faking `exact`.
 */
export type AbsenceReason = 'not-attempted' | 'not-applicable';

const ABSENCE_REASONS: readonly AbsenceReason[] = Object.freeze([
	'not-attempted',
	'not-applicable'
]);

const ABSENCE_REASON_SET = new Set<string>(ABSENCE_REASONS);

/** Status of a {@link RecoveryOutcome}: a recovery status or `absence`. */
export type RecoveryOutcomeStatus = RecoveryStatus | 'absence';

/** Why a failed recovery is explainable: a catalog diagnostic link. */
export interface FailedDiagnosticLink {
	/** A registered diagnostic code (validated against the catalog). */
	readonly code: DiagnosticCode;
	/** Validated against the code's closed, bounded `details` schema. */
	readonly details: DiagnosticDetails;
}

/** Shared shape of every outcome. */
interface RecoveryOutcomeBase {
	readonly kind: 'recovery-outcome';
	readonly status: RecoveryOutcomeStatus;
}

/** Trusted semantics read directly, no semantic rewriting. */
export interface ExactRecoveryOutcome extends RecoveryOutcomeBase {
	readonly status: 'exact';
}

/** Deterministically recovered from multiple pieces of evidence. */
export interface ReconstructedRecoveryOutcome extends RecoveryOutcomeBase {
	readonly status: 'reconstructed';
}

/** The target semantics existed but recovery failed; linked to a diagnostic. */
export interface FailedRecoveryOutcome extends RecoveryOutcomeBase {
	readonly status: 'failed';
	readonly diagnostic: FailedDiagnosticLink;
}

/** Not attempted or not applicable. */
export interface AbsenceRecoveryOutcome extends RecoveryOutcomeBase {
	readonly status: 'absence';
	readonly reason: AbsenceReason;
}

/** One recovery attempt outcome: pure, deep-frozen, serializable data. */
export type RecoveryOutcome =
	| ExactRecoveryOutcome
	| ReconstructedRecoveryOutcome
	| FailedRecoveryOutcome
	| AbsenceRecoveryOutcome;

/** Discriminated result, mirroring the catalog's `Result` pattern. */
export type RecoveryOutcomeResult =
	| { readonly ok: true; readonly value: RecoveryOutcome }
	| { readonly ok: false; readonly error: RecoveryOutcomeValidationError };

/** Why an input was rejected; the offending field is named when known. */
export interface RecoveryOutcomeValidationError {
	readonly reason:
		| 'not-an-object'
		| 'undeclared-field'
		| 'unknown-status'
		| 'unknown-absence-reason'
		| 'wrong-type'
		| 'missing-required-field'
		| 'field-not-allowed-for-status'
		| 'unknown-diagnostic-code'
		| 'invalid-diagnostic-details'
		/** A fuzzy numeric confidence was supplied; forbidden by RFC-3303. */
		| 'numeric-confidence-forbidden';
	readonly field?: string;
}

/** Declared input fields; anything else is rejected. */
const DECLARED_FIELDS = new Set<string>([
	'kind',
	'status',
	'diagnostic',
	'reason'
]);

/**
 * Field names that must never appear on a recovery outcome. Supplying a
 * `confidence` (of any type, numeric or otherwise) is rejected with its own
 * error reason so the closed-vocabulary rule is observable.
 */
const FORBIDDEN_FIELDS = new Set<string>(['confidence']);

// ---------------------------------------------------------------------------
// Privacy helpers (bounded, credential-free summaries only)
// ---------------------------------------------------------------------------

/** Maximum length of one string value inside a failed diagnostic link. */
export const MAX_DIAGNOSTIC_LINK_STRING_LENGTH = 1024;

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Query parameter names (case-insensitive) masked in details strings. */
const SENSITIVE_QUERY_KEYS = new Set<string>([
	'token',
	'access_token',
	'auth',
	'key',
	'apikey',
	'api_key',
	'secret',
	'password',
	'passwd',
	'session',
	'sessionid',
	'sig',
	'signature',
	'cookie',
	'credential'
]);

const REDACTED_SENSITIVE_VALUE = '[redacted]';

function redactSensitiveQueryParams(value: string): string {
	return value.replace(
		/(^|[?&;\s])([A-Za-z0-9_-]+)=([^&#\s]*)/g,
		(match, lead, key, val) =>
			SENSITIVE_QUERY_KEYS.has(String(key).toLowerCase())
				? `${lead}${key}=${REDACTED_SENSITIVE_VALUE}`
				: match
	);
}

/** Strip credentials, sensitive query params, and control characters. */
function sanitizeDetailString(value: string): string {
	return redactSensitiveQueryParams(redactUrlCredentials(value)).replace(
		CONTROL_CHARACTER_PATTERN,
		''
	);
}

// ---------------------------------------------------------------------------
// Canonical construction
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null) return false;
	try {
		return !Array.isArray(value);
	} catch {
		return false;
	}
}

function validationError(
	reason: RecoveryOutcomeValidationError['reason'],
	field?: string
): { ok: false; error: RecoveryOutcomeValidationError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {})
		})
	};
}

function buildFailedDiagnosticLink(
	raw: unknown
):
	| { readonly ok: true; readonly value: FailedDiagnosticLink }
	| { readonly ok: false; readonly error: RecoveryOutcomeValidationError } {
	if (!isRecord(raw)) return validationError('wrong-type', 'diagnostic');
	for (const key of Object.keys(raw)) {
		if (key !== 'code' && key !== 'details') {
			return validationError('invalid-diagnostic-details', `diagnostic.${key}`);
		}
	}
	const code = raw['code'];
	if (typeof code !== 'string' || getDiagnosticDefinition(code) === undefined) {
		return validationError('unknown-diagnostic-code', 'diagnostic.code');
	}
	const rawDetails = raw['details'];
	let details: unknown;
	if (isRecord(rawDetails)) {
		const sanitized: Record<string, unknown> = {};
		for (const key of Object.keys(rawDetails)) {
			const value = rawDetails[key];
			sanitized[key] =
				typeof value === 'string'
					? sanitizeDetailString(value).slice(
							0,
							MAX_DIAGNOSTIC_LINK_STRING_LENGTH
						)
					: value;
		}
		details = sanitized;
	} else if (rawDetails === undefined) {
		details = undefined;
	} else {
		return validationError('wrong-type', 'diagnostic.details');
	}
	const validated = validateDiagnosticDetails(code, details);
	if (!validated.ok) {
		return validationError('invalid-diagnostic-details', 'diagnostic.details');
	}
	return {
		ok: true,
		value: Object.freeze({ code: code as DiagnosticCode, details: validated.value })
	};
}

/**
 * Build one canonical, deep-frozen {@link RecoveryOutcome} from an `unknown`
 * input. Total: rejects (never throws) on non-objects, undeclared fields, a
 * forbidden `confidence` field, unknown statuses, and status-inconsistent
 * fields (`diagnostic` only on `failed`, `reason` only on `absence`). A
 * `failed` outcome must carry a catalog-validated diagnostic link whose
 * details are bounded and credential-free.
 */
export function createRecoveryOutcome(input: unknown): RecoveryOutcomeResult {
	try {
		if (!isRecord(input)) return validationError('not-an-object');

		for (const key of Object.keys(input)) {
			if (FORBIDDEN_FIELDS.has(key)) {
				return validationError('numeric-confidence-forbidden', key);
			}
			if (!DECLARED_FIELDS.has(key)) {
				return validationError('undeclared-field', key);
			}
		}

		if (input['kind'] !== 'recovery-outcome') {
			return validationError('wrong-type', 'kind');
		}

		const status = input['status'];
		if (typeof status !== 'string') {
			return validationError('unknown-status', 'status');
		}
		if (
			status !== 'absence' &&
			!RECOVERY_STATUS_SET.has(status)
		) {
			return validationError('unknown-status', 'status');
		}

		const rawDiagnostic = input['diagnostic'];
		const rawReason = input['reason'];

		if (status === 'failed') {
			if (rawDiagnostic === undefined) {
				return validationError('missing-required-field', 'diagnostic');
			}
			if (rawReason !== undefined) {
				return validationError('field-not-allowed-for-status', 'reason');
			}
			const link = buildFailedDiagnosticLink(rawDiagnostic);
			if (!link.ok) return { ok: false, error: link.error };
			return {
				ok: true,
				value: deepFreeze({
					kind: 'recovery-outcome' as const,
					status: 'failed' as const,
					diagnostic: link.value
				}) as FailedRecoveryOutcome
			};
		}

		if (rawDiagnostic !== undefined) {
			return validationError('field-not-allowed-for-status', 'diagnostic');
		}

		if (status === 'absence') {
			if (rawReason === undefined) {
				return validationError('missing-required-field', 'reason');
			}
			if (
				typeof rawReason !== 'string' ||
				!ABSENCE_REASON_SET.has(rawReason)
			) {
				return validationError('unknown-absence-reason', 'reason');
			}
			return {
				ok: true,
				value: Object.freeze({
					kind: 'recovery-outcome' as const,
					status: 'absence' as const,
					reason: rawReason as AbsenceReason
				}) as AbsenceRecoveryOutcome
			};
		}
		if (rawReason !== undefined) {
			return validationError('field-not-allowed-for-status', 'reason');
		}

		return {
			ok: true,
			value: Object.freeze({
				kind: 'recovery-outcome' as const,
				status: status as RecoveryStatus
			}) as ExactRecoveryOutcome | ReconstructedRecoveryOutcome
		};
	} catch {
		return validationError('wrong-type');
	}
}

/** Pure predicate: is the value a canonical outcome shape? */
export function isRecoveryOutcome(value: unknown): value is RecoveryOutcome {
	if (!isRecord(value)) return false;
	if (value['kind'] !== 'recovery-outcome') return false;
	if (!Object.isFrozen(value)) return false;
	const result = createRecoveryOutcome(value);
	return result.ok && result.value.status === value['status'];
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/**
 * Serialize one outcome deterministically. Field order is fixed (`kind`,
 * `status`, then `diagnostic` for failed or `reason` for absence);
 * `diagnostic.details` keys are emitted in catalog schema order. Safe for
 * golden tests.
 */
export function serializeRecoveryOutcome(outcome: RecoveryOutcome): string {
	if (outcome.status === 'failed') {
		const details: Record<string, string | number | boolean> = {};
		const definition = getDiagnosticDefinition(outcome.diagnostic.code);
		if (definition !== undefined) {
			for (const field of definition.details) {
				const value = outcome.diagnostic.details[field.name];
				if (value !== undefined) {
					details[field.name] = value;
				}
			}
		}
		return JSON.stringify({
			kind: outcome.kind,
			status: outcome.status,
			diagnostic: {
				code: outcome.diagnostic.code,
				details
			}
		});
	}
	if (outcome.status === 'absence') {
		return JSON.stringify({
			kind: outcome.kind,
			status: outcome.status,
			reason: outcome.reason
		});
	}
	return JSON.stringify({
		kind: outcome.kind,
		status: outcome.status
	});
}

// ---------------------------------------------------------------------------
// Freezing
// ---------------------------------------------------------------------------

/** Recursively freeze a plain-data value (arrays and plain objects only). */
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
