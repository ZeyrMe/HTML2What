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
 * What lives here (Story B):
 * - deterministic, recomputable aggregation of recovery outcomes by
 *   behavior / handler / stage: closed-field `RecoveryQualityItem` inputs
 *   (with a total canonical constructor) and a pure aggregator producing
 *   grouped status counts plus a deduplicated key-failure list. There is
 *   deliberately NO single quality score or percentage: a critical math
 *   failure must never be averaged away (RFC-3303), it stays visible as a
 *   `keyFailures` entry with a diagnostic code.
 *
 * What deliberately does NOT live here (Story C boundaries):
 * - global privacy/size budgets, URL credential scrubbing of arbitrary
 *   payloads, and truncation diagnostics (Story C).
 * - document-level quality summaries or scores;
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
	type DiagnosticDetails,
	type DiagnosticStage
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

// ---------------------------------------------------------------------------
// Recovery quality aggregation (RFC-3303 Story B)
// ---------------------------------------------------------------------------

/**
 * One aggregation input: a single recovery attempt, attributed to a
 * behavior (the semantic capability being recovered, e.g. `math`, `code`,
 * `image`, `footnote`), a pipeline stage, and optionally the handler that
 * performed it. All fields are bounded identifiers — never page text.
 */
export interface RecoveryQualityItem {
	readonly kind: 'quality-item';
	readonly behavior: string;
	readonly stage: DiagnosticStage;
	readonly status: RecoveryOutcomeStatus;
	/** Handler that performed the attempt; omitted when stage is handler-free. */
	readonly handlerId?: string;
	/** Rule that produced the attempt; omitted when no rule was involved. */
	readonly ruleId?: string;
	/** Required iff `status === 'failed'`: the catalog code explaining it. */
	readonly diagnosticCode?: DiagnosticCode;
}

/** Discriminated result for {@link createRecoveryQualityItem}. */
export type RecoveryQualityItemResult =
	| { readonly ok: true; readonly value: RecoveryQualityItem }
	| { readonly ok: false; readonly error: RecoveryQualityValidationError };

/** Why a quality item input was rejected; the offending field is named. */
export interface RecoveryQualityValidationError {
	readonly reason:
		| 'not-an-object'
		| 'undeclared-field'
		| 'wrong-type'
		| 'unknown-status'
		| 'unknown-stage'
		| 'unknown-diagnostic-code'
		| 'missing-required-field'
		| 'field-not-allowed-for-status';
	readonly field?: string;
}

/** Maximum length of one identifier (`behavior`, `handlerId`) in characters. */
export const MAX_QUALITY_IDENTIFIER_LENGTH = 128;

/** Declared input fields; anything else is rejected. */
const QUALITY_ITEM_FIELDS = new Set<string>([
	'kind',
	'behavior',
	'stage',
	'status',
	'handlerId',
	'ruleId',
	'diagnosticCode'
]);

/** Canonical stage order for stable output ordering (RFC-3301 vocabulary). */
const CANONICAL_STAGE_ORDER: readonly DiagnosticStage[] = Object.freeze([
	'parse',
	'find',
	'recover',
	'filter',
	'normalize',
	'profile',
	'security',
	'export'
]);

const STAGE_RANK = new Map<string, number>(
	CANONICAL_STAGE_ORDER.map((stage, index) => [stage, index] as const)
);

/** Handler bucket used when a quality item carries no `handlerId`. */
export const NO_HANDLER_ID = '(no-handler)';

/** Rule bucket used when a quality item carries no `ruleId`. */
export const NO_RULE_ID = '(no-rule)';

/**
 * Upper bound on distinct behavior groups; excess behaviors are merged into
 * the reserved `{OVERFLOW_BEHAVIOR}` group (their stage/handler breakdown is
 * not kept). Deterministic: the lexicographically first behaviors are kept.
 */
export const MAX_QUALITY_BEHAVIORS = 64;

/** Reserved behavior bucket for behaviors beyond {@link MAX_QUALITY_BEHAVIORS}. */
export const OVERFLOW_BEHAVIOR = '(overflow)';

/**
 * Upper bound on distinct key-failure groups; excess groups are dropped from
 * `keyFailures` but still counted in `overflowFailureGroups`. Deterministic:
 * the first groups in the summary's stable sort order are kept.
 */
export const MAX_QUALITY_FAILURE_GROUPS = 256;

/** Fixed-field status counters; never reduced to one number. */
export interface RecoveryStatusCounts {
	readonly exact: number;
	readonly reconstructed: number;
	readonly failed: number;
	readonly absence: number;
	readonly total: number;
}

/** Status counts for one stage of one behavior, in canonical stage order. */
export interface BehaviorStageCounts extends RecoveryStatusCounts {
	readonly stage: DiagnosticStage;
}

/** Status counts for one handler of one behavior, sorted by `handlerId`. */
export interface BehaviorHandlerCounts extends RecoveryStatusCounts {
	readonly handlerId: string;
}

/** Status counts for one rule of one behavior, sorted by `ruleId`. */
export interface BehaviorRuleCounts extends RecoveryStatusCounts {
	readonly ruleId: string;
}

/** Per-behavior aggregation: counts, then stage, handler, and rule breakdowns. */
export interface BehaviorAggregation extends RecoveryStatusCounts {
	readonly behavior: string;
	readonly stages: readonly BehaviorStageCounts[];
	readonly handlers: readonly BehaviorHandlerCounts[];
	readonly rules: readonly BehaviorRuleCounts[];
}

/**
 * One deduplicated key failure: every distinct (behavior, stage, handler,
 * diagnostic code) failure combination, with its occurrence count. A failed
 * math recovery stays visible here no matter how many `exact` outcomes
 * surround it — failures are never averaged away.
 */
export interface RecoveryFailureGroup {
	readonly behavior: string;
	readonly stage: DiagnosticStage;
	readonly handlerId: string;
	readonly diagnosticCode: DiagnosticCode;
	readonly count: number;
}

/**
 * The aggregate quality summary: pure, deep-frozen, recomputable data.
 * Grouped counts and a key-failure list only — no single quality score.
 */
export interface RecoveryQualitySummary {
	readonly kind: 'quality-summary';
	readonly itemTotal: number;
	readonly behaviors: readonly BehaviorAggregation[];
	readonly keyFailures: readonly RecoveryFailureGroup[];
	/** Failure groups beyond {@link MAX_QUALITY_FAILURE_GROUPS}, dropped. */
	readonly overflowFailureGroups: number;
	/** Whether any behavior was merged into `{OVERFLOW_BEHAVIOR}`. */
	readonly behaviorOverflowed: boolean;
}

function qualityError(
	reason: RecoveryQualityValidationError['reason'],
	field?: string
): { ok: false; error: RecoveryQualityValidationError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {})
		})
	};
}

function cleanIdentifier(value: unknown, field: string) {
	if (typeof value !== 'string' || value.length === 0) {
		return qualityError('wrong-type', field);
	}
	const cleaned = value.slice(0, MAX_QUALITY_IDENTIFIER_LENGTH);
	return { ok: true as const, value: cleaned };
}

/**
 * Build one canonical, deep-frozen {@link RecoveryQualityItem} from an
 * `unknown` input. Total: rejects (never throws) on non-objects, undeclared
 * fields, unknown statuses/stages/codes, and status-inconsistent fields
 * (`diagnosticCode` only on `failed`, required there).
 */
export function createRecoveryQualityItem(input: unknown): RecoveryQualityItemResult {
	try {
		if (!isRecord(input)) return qualityError('not-an-object');

		for (const key of Object.keys(input)) {
			if (!QUALITY_ITEM_FIELDS.has(key)) {
				return qualityError('undeclared-field', key);
			}
		}

		if (input['kind'] !== 'quality-item') {
			return qualityError('wrong-type', 'kind');
		}

		const behavior = cleanIdentifier(input['behavior'], 'behavior');
		if (!behavior.ok) return behavior;

		const stage = input['stage'];
		if (typeof stage !== 'string' || !STAGE_RANK.has(stage)) {
			return qualityError('unknown-stage', 'stage');
		}

		const status = input['status'];
		if (typeof status !== 'string' || !(status === 'absence' || RECOVERY_STATUS_SET.has(status))) {
			return qualityError('unknown-status', 'status');
		}

		const rawHandler = input['handlerId'];
		let handlerId: string | undefined;
		if (rawHandler !== undefined) {
			const handler = cleanIdentifier(rawHandler, 'handlerId');
			if (!handler.ok) return handler;
			handlerId = handler.value;
		}

		const rawRule = input['ruleId'];
		let ruleId: string | undefined;
		if (rawRule !== undefined) {
			const rule = cleanIdentifier(rawRule, 'ruleId');
			if (!rule.ok) return rule;
			ruleId = rule.value;
		}

		const rawCode = input['diagnosticCode'];
		let diagnosticCode: DiagnosticCode | undefined;
		if (status === 'failed') {
			if (rawCode === undefined) {
				return qualityError('missing-required-field', 'diagnosticCode');
			}
			if (typeof rawCode !== 'string' || getDiagnosticDefinition(rawCode) === undefined) {
				return qualityError('unknown-diagnostic-code', 'diagnosticCode');
			}
			diagnosticCode = rawCode as DiagnosticCode;
		} else if (rawCode !== undefined) {
			return qualityError('field-not-allowed-for-status', 'diagnosticCode');
		}

		return {
			ok: true,
			value: deepFreeze({
				kind: 'quality-item' as const,
				behavior: behavior.value,
				stage: stage as DiagnosticStage,
				status: status as RecoveryOutcomeStatus,
				...(handlerId !== undefined ? { handlerId } : {}),
				...(ruleId !== undefined ? { ruleId } : {}),
				...(diagnosticCode !== undefined ? { diagnosticCode } : {})
			}) as RecoveryQualityItem
		};
	} catch {
		return qualityError('not-an-object');
	}
}

interface MutableCounts {
	exact: number;
	reconstructed: number;
	failed: number;
	absence: number;
	total: number;
}

function emptyCounts(): MutableCounts {
	return { exact: 0, reconstructed: 0, failed: 0, absence: 0, total: 0 };
}

function addStatus(counts: MutableCounts, status: RecoveryOutcomeStatus): void {
	counts.total += 1;
	counts[status] += 1;
}

function freezeCounts(counts: MutableCounts): RecoveryStatusCounts {
	return Object.freeze({
		exact: counts.exact,
		reconstructed: counts.reconstructed,
		failed: counts.failed,
		absence: counts.absence,
		total: counts.total
	});
}

function compareStrings(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Aggregate recovery quality from the raw item list. Pure and
 * deterministic: the same items (in any order) always produce the exact
 * same summary, and the summary is fully recomputable from the items.
 *
 * Output shape:
 * - `behaviors`: one group per behavior, sorted by behavior (reserved
 *   `{OVERFLOW_BEHAVIOR}` last), each with status counts plus a
 *   stage breakdown (canonical stage order), a handler breakdown
 *   (sorted by `handlerId`, `{NO_HANDLER_ID}` for handler-free items),
 *   and a rule breakdown (sorted by `ruleId`, `{NO_RULE_ID}` for
 *   rule-free items);
 * - `keyFailures`: every distinct failed (behavior, stage, handler,
 *   diagnostic code) combination with its count, sorted by behavior, then
 *   stage rank, then handler, then code — so a critical math failure is
 *   always visible, never averaged into a percentage.
 *
 * Bounded: distinct groups are capped by {@link MAX_QUALITY_BEHAVIORS} and
 * {@link MAX_QUALITY_FAILURE_GROUPS}; overflow is reported explicitly, never
 * silent. Accepts any iterable of items; non-canonical values are ignored
 * (counting only validated canonical items keeps the result recomputable).
 */
export function aggregateRecoveryQuality(
	items: Iterable<RecoveryQualityItem>
): RecoveryQualitySummary {
	const behaviorCounts = new Map<string, MutableCounts>();
	const behaviorStages = new Map<string, Map<DiagnosticStage, MutableCounts>>();
	const behaviorHandlers = new Map<string, Map<string, MutableCounts>>();
	const behaviorRules = new Map<string, Map<string, MutableCounts>>();
	const failureGroups = new Map<string, MutableCounts & {
		behavior: string;
		stage: DiagnosticStage;
		handlerId: string;
		diagnosticCode: DiagnosticCode;
	}>();
	let itemTotal = 0;

	for (const raw of items) {
		const item = createRecoveryQualityItem(raw);
		if (!item.ok) continue;
		const { behavior, stage, status } = item.value;
		const handlerId = item.value.handlerId ?? NO_HANDLER_ID;
		const ruleId = item.value.ruleId ?? NO_RULE_ID;

		itemTotal += 1;

		let counts = behaviorCounts.get(behavior);
		if (counts === undefined) {
			counts = emptyCounts();
			behaviorCounts.set(behavior, counts);
		}
		addStatus(counts, status);

		let stages = behaviorStages.get(behavior);
		if (stages === undefined) {
			stages = new Map();
			behaviorStages.set(behavior, stages);
		}
		let stageCounts = stages.get(stage);
		if (stageCounts === undefined) {
			stageCounts = emptyCounts();
			stages.set(stage, stageCounts);
		}
		addStatus(stageCounts, status);

		let handlers = behaviorHandlers.get(behavior);
		if (handlers === undefined) {
			handlers = new Map();
			behaviorHandlers.set(behavior, handlers);
		}
		let handlerCounts = handlers.get(handlerId);
		if (handlerCounts === undefined) {
			handlerCounts = emptyCounts();
			handlers.set(handlerId, handlerCounts);
		}
		addStatus(handlerCounts, status);

		let rules = behaviorRules.get(behavior);
		if (rules === undefined) {
			rules = new Map();
			behaviorRules.set(behavior, rules);
		}
		let ruleCounts = rules.get(ruleId);
		if (ruleCounts === undefined) {
			ruleCounts = emptyCounts();
			rules.set(ruleId, ruleCounts);
		}
		addStatus(ruleCounts, status);

		if (status === 'failed' && item.value.diagnosticCode !== undefined) {
			const diagnosticCode = item.value.diagnosticCode;
			const key = `${behavior}\u0000${stage}\u0000${handlerId}\u0000${diagnosticCode}`;
			let group = failureGroups.get(key);
			if (group === undefined) {
				group = {
					behavior,
					stage,
					handlerId,
					diagnosticCode,
					exact: 0,
					reconstructed: 0,
					failed: 0,
					absence: 0,
					total: 0
				};
				failureGroups.set(key, group);
			}
			group.total += 1;
		}
	}

	// Behavior groups: lexicographic, with the reserved overflow bucket last.
	const sortedBehaviors = Array.from(behaviorCounts.keys()).sort(compareStrings);
	const keptBehaviors =
		sortedBehaviors.length > MAX_QUALITY_BEHAVIORS
			? sortedBehaviors.slice(0, MAX_QUALITY_BEHAVIORS)
			: sortedBehaviors;
	const overflowBehaviors = sortedBehaviors.filter((b) => !keptBehaviors.includes(b));
	const behaviorOverflowed = overflowBehaviors.length > 0;

	const behaviorGroups: BehaviorAggregation[] = [];

	function appendBehavior(behavior: string): void {
		const counts = behaviorCounts.get(behavior);
		if (counts === undefined) return;
		const stages = Array.from(
			(behaviorStages.get(behavior) ?? new Map<DiagnosticStage, MutableCounts>()).entries()
		)
			.sort((a, b) => (STAGE_RANK.get(a[0]) ?? 0) - (STAGE_RANK.get(b[0]) ?? 0))
			.map(
				([stage, stageCounts]): BehaviorStageCounts =>
					Object.freeze({ stage, ...freezeCounts(stageCounts) })
			);
		const handlers = Array.from(
			(behaviorHandlers.get(behavior) ?? new Map<string, MutableCounts>()).entries()
		)
			.sort((a, b) => compareStrings(a[0], b[0]))
			.map(
				([handlerId, handlerCounts]): BehaviorHandlerCounts =>
					Object.freeze({ handlerId, ...freezeCounts(handlerCounts) })
			);
		const rules = Array.from(
			(behaviorRules.get(behavior) ?? new Map<string, MutableCounts>()).entries()
		)
			.sort((a, b) => compareStrings(a[0], b[0]))
			.map(
				([ruleId, ruleCounts]): BehaviorRuleCounts =>
					Object.freeze({ ruleId, ...freezeCounts(ruleCounts) })
			);
		behaviorGroups.push(
			Object.freeze({
				behavior,
				...freezeCounts(counts),
				stages: Object.freeze(stages),
				handlers: Object.freeze(handlers),
				rules: Object.freeze(rules)
			})
		);
	}

	for (const behavior of keptBehaviors) appendBehavior(behavior);
	if (behaviorOverflowed) {
		// Merge overflow behaviors into counts-only groups under the reserved bucket.
		const merged = emptyCounts();
		for (const behavior of overflowBehaviors) {
			const counts = behaviorCounts.get(behavior);
			if (counts !== undefined) {
				merged.exact += counts.exact;
				merged.reconstructed += counts.reconstructed;
				merged.failed += counts.failed;
				merged.absence += counts.absence;
				merged.total += counts.total;
			}
		}
		behaviorGroups.push(
			Object.freeze({
				behavior: OVERFLOW_BEHAVIOR,
				...freezeCounts(merged),
				stages: Object.freeze([]),
				handlers: Object.freeze([]),
				rules: Object.freeze([])
			})
		);
	}

	// Key failures: stable sort (behavior, stage rank, handler, code), capped.
	const sortedFailures = Array.from(failureGroups.values())
		.map((group) => ({
			value: Object.freeze({
				behavior: group.behavior,
				stage: group.stage,
				handlerId: group.handlerId,
				diagnosticCode: group.diagnosticCode,
				count: group.total
			}) as RecoveryFailureGroup,
			stageRank: STAGE_RANK.get(group.stage) ?? 0
		}))
		.sort(
			(a, b) =>
				compareStrings(a.value.behavior, b.value.behavior) ||
				a.stageRank - b.stageRank ||
				compareStrings(a.value.handlerId, b.value.handlerId) ||
				compareStrings(a.value.diagnosticCode, b.value.diagnosticCode)
		);
	const keptFailures = sortedFailures.slice(0, MAX_QUALITY_FAILURE_GROUPS);
	const overflowFailureGroups = sortedFailures.length - keptFailures.length;

	return deepFreeze({
		kind: 'quality-summary' as const,
		itemTotal,
		behaviors: Object.freeze(behaviorGroups),
		keyFailures: Object.freeze(keptFailures.map((entry) => entry.value)),
		overflowFailureGroups,
		behaviorOverflowed
	}) as RecoveryQualitySummary;
}

/**
 * Serialize one summary deterministically. Field order is fixed (`kind`,
 * `itemTotal`, `behaviors`, `keyFailures`, `overflowFailureGroups`,
 * `behaviorOverflowed`); within groups: `behavior` + counts (`exact`,
 * `reconstructed`, `failed`, `absence`, `total`) then `stages`/`handlers`/
 * `rules` (`stage`/`handlerId`/`ruleId` first, then the same count fields); within failure
 * groups: `behavior`, `stage`, `handlerId`, `diagnosticCode`, `count`.
 * Safe for golden tests.
 */
export function serializeRecoveryQualitySummary(summary: RecoveryQualitySummary): string {
	return JSON.stringify({
		kind: summary.kind,
		itemTotal: summary.itemTotal,
		behaviors: summary.behaviors.map((behavior) => ({
			behavior: behavior.behavior,
			exact: behavior.exact,
			reconstructed: behavior.reconstructed,
			failed: behavior.failed,
			absence: behavior.absence,
			total: behavior.total,
			stages: behavior.stages.map((stage) => ({
				stage: stage.stage,
				exact: stage.exact,
				reconstructed: stage.reconstructed,
				failed: stage.failed,
				absence: stage.absence,
				total: stage.total
			})),
			handlers: behavior.handlers.map((handler) => ({
				handlerId: handler.handlerId,
				exact: handler.exact,
				reconstructed: handler.reconstructed,
				failed: handler.failed,
				absence: handler.absence,
				total: handler.total
			})),
			rules: behavior.rules.map((rule) => ({
				ruleId: rule.ruleId,
				exact: rule.exact,
				reconstructed: rule.reconstructed,
				failed: rule.failed,
				absence: rule.absence,
				total: rule.total
			}))
		})),
		keyFailures: summary.keyFailures.map((failure) => ({
			behavior: failure.behavior,
			stage: failure.stage,
			handlerId: failure.handlerId,
			diagnosticCode: failure.diagnosticCode,
			count: failure.count
		})),
		overflowFailureGroups: summary.overflowFailureGroups,
		behaviorOverflowed: summary.behaviorOverflowed
	});
}
