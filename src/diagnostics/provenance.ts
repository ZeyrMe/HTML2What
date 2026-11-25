/**
 * Provenance model: entries, stable ids, and a deduplicating store
 * (RFC-3302 Story A).
 *
 * Provenance is structured data lineage, not a log. A provenance entry says
 * where a piece of extracted content came from (source), at which pipeline
 * stage it was produced, by which rule/handler, at which original location,
 * with what bounded evidence, and with which recovery status. Profile nodes
 * and metadata claims reference entries by stable id only (Story B) — the
 * store deduplicates identical evidence so history is never copied per node.
 *
 * What lives here (Story A):
 * - the type vocabulary: source (closed set dom/api/extractor/rule/fallback),
 *   stage (aligned with the pipeline `DiagnosticStage`), recovery status
 *   (`exact | reconstructed | failed` — extendable by widening the union in
 *   one place, never a fuzzy numeric confidence), rule/handler ids,
 *   location, and evidence summaries;
 * - deterministic, host-free stable id generation from the semantic key
 *   (same evidence / same key => same id, same first-seen entry);
 * - a canonical entry constructor and a dedup store with first-seen
 *   ordering, an entry budget, and total (never-throw) validation.
 *
 * Security budget (RFC-3302 acceptance — default output carries no full
 * original content and no credentials):
 * - locations, selectors, rule/handler ids, and evidence summaries are
 *   bounded string summaries: control characters are stripped, URL userinfo
 *   credentials are redacted (via the RFC-2203 redactor), sensitive query
 *   parameters (token/cookie/secret/…) are masked, and everything is
 *   truncated to a per-field cap;
 * - the input schema is closed: only declared fields are accepted. DOM
 *   objects, `Error`s, and arbitrary object bodies (`stack`, `cause`,
 *   `node`, …) are rejected as undeclared fields or wrong types and counted
 *   in `invalidCount` — they can never pollute the store;
 * - every emitted value is deep-frozen and plain-data serializable; no DOM
 *   node ever enters an entry (accepted only as `unknown`, checked, dropped).
 *
 * What deliberately does NOT live here (Story B/C boundaries):
 * - Profile/metadata schema integration and dangling-reference validation
 *   (Story B);
 * - DOM/extractor/handler evidence production and "final adopter" marking
 *   (Story C).
 *
 * Module constraints:
 * - Pure and DOM-free: no DOM types, no host globals (no `crypto`, ids are a
 *   pure deterministic hash), no clock, no logger, never throws on
 *   user-shaped input.
 * - Serialization is schema-stable: fixed field order, optional fields
 *   emitted only when defined. Safe for golden tests.
 */

import { redactUrlCredentials } from "../core/pipeline/removal-events";
import type { DiagnosticStage } from "./catalog";

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Closed set of provenance sources. */
export type ProvenanceSource =
	"dom" | "api" | "extractor" | "rule" | "fallback";

/**
 * Recovery status. Extendable by widening this union in one place — but it
 * must stay a small closed vocabulary; a numeric `confidence` is deliberately
 * NOT representable (RFC-3302 / P3.3).
 */
export type RecoveryStatus = "exact" | "reconstructed" | "failed";

/** Where the original data lived, as a bounded summary. */
export interface ProvenanceLocation {
	readonly kind: "dom-path" | "profile-path" | "source-ref";
	readonly value: string;
}

/** One bounded piece of evidence supporting an entry's claim. */
export interface ProvenanceEvidence {
	readonly kind:
		| "text"
		| "attribute"
		| "metadata"
		| "api-field"
		| "rule-input"
		| "handler-output";
	/** Bounded summary; never full original content. */
	readonly summary: string;
	/** Whether the summary was clipped to its cap. */
	readonly truncated: boolean;
}

/** A canonical provenance entry: everything above plus its stable id. */
export interface ProvenanceEntry {
	readonly id: string;
	readonly kind: "provenance";
	readonly source: ProvenanceSource;
	readonly stage: DiagnosticStage;
	readonly status: RecoveryStatus;
	readonly ruleId?: string;
	readonly handlerId?: string;
	readonly selector?: string;
	readonly location?: ProvenanceLocation;
	readonly evidence?: readonly ProvenanceEvidence[];
}

/** Validated input accepted by the store (strings only; objects are rejected). */
export interface ProvenanceInput {
	readonly source: ProvenanceSource;
	readonly stage: DiagnosticStage;
	readonly status: RecoveryStatus;
	readonly ruleId?: string;
	readonly handlerId?: string;
	readonly selector?: string;
	readonly location?: ProvenanceLocation;
	readonly evidence?: readonly ProvenanceEvidence[];
}

/** Discriminated result, mirroring the catalog's `Result` pattern. */
export type ProvenanceEntryResult =
	| { readonly ok: true; readonly value: ProvenanceEntry }
	| { readonly ok: false; readonly error: ProvenanceValidationError };

export type ProvenanceRecordResult =
	| { readonly ok: true; readonly id: string; readonly deduplicated: boolean }
	| { readonly ok: false; readonly error: ProvenanceValidationError };

/** Why an input was rejected; the offending field is named when known. */
export interface ProvenanceValidationError {
	readonly reason:
		| "not-an-object"
		| "undeclared-field"
		| "missing-required-field"
		| "wrong-type"
		| "unknown-source"
		| "unknown-stage"
		| "unknown-status"
		| "too-many-evidence"
		| "budget-exhausted";
	readonly field?: string;
}

// ---------------------------------------------------------------------------
// Bounds (security budget)
// ---------------------------------------------------------------------------

/** Maximum number of distinct entries a store keeps. */
export const MAX_PROVENANCE_ENTRIES = 500;

/** Maximum length of a rule or handler id. */
export const MAX_PROVENANCE_IDENTIFIER_LENGTH = 128;

/** Maximum length of a location value. */
export const MAX_PROVENANCE_LOCATION_LENGTH = 512;

/** Maximum length of a CSS selector summary. */
export const MAX_PROVENANCE_SELECTOR_LENGTH = 256;

/** Maximum length of one evidence summary. */
export const MAX_PROVENANCE_EVIDENCE_LENGTH = 256;

/** Maximum number of evidence items per entry. */
export const MAX_PROVENANCE_EVIDENCE_ITEMS = 4;

const CONTROL_CHARACTER_PATTERN =
	/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

const PROVENANCE_SOURCES = new Set<string>([
	"dom",
	"api",
	"extractor",
	"rule",
	"fallback",
]);

const PROVENANCE_STATUSES = new Set<string>([
	"exact",
	"reconstructed",
	"failed",
]);

const PROVENANCE_STAGES = new Set<string>([
	"parse",
	"find",
	"recover",
	"filter",
	"normalize",
	"profile",
	"security",
	"export",
]);

const PROVENANCE_LOCATION_KINDS = new Set<string>([
	"dom-path",
	"profile-path",
	"source-ref",
]);

const PROVENANCE_EVIDENCE_KINDS = new Set<string>([
	"text",
	"attribute",
	"metadata",
	"api-field",
	"rule-input",
	"handler-output",
]);

/** Declared input fields; anything else (stack, cause, node, …) is rejected. */
const DECLARED_FIELDS = new Set<string>([
	"source",
	"stage",
	"status",
	"ruleId",
	"handlerId",
	"selector",
	"location",
	"evidence",
]);

/** Query parameter names (case-insensitive) masked in summaries. */
const SENSITIVE_QUERY_KEYS = new Set<string>([
	"token",
	"access_token",
	"auth",
	"key",
	"apikey",
	"api_key",
	"secret",
	"password",
	"passwd",
	"session",
	"sessionid",
	"sig",
	"signature",
	"cookie",
	"credential",
]);

const REDACTED_SENSITIVE_VALUE = "[redacted]";

/**
 * Masks values of sensitive query parameters (`?token=…&signature=…`).
 * Applied after URL credential redaction, so leaked tokens and cookies never
 * reach a provenance summary.
 */
function redactSensitiveQueryParams(value: string): string {
	return value.replace(
		/(^|[?&;\s])([A-Za-z0-9_-]+)=([^&#\s]*)/g,
		(match, lead, key, val) =>
			SENSITIVE_QUERY_KEYS.has(String(key).toLowerCase())
				? `${lead}${key}=${REDACTED_SENSITIVE_VALUE}`
				: match,
	);
}

/** Full summary sanitizer: credentials, sensitive params, control chars, cap. */
function sanitizeSummary(
	value: string,
	maxLength: number,
): { text: string; truncated: boolean } {
	const cleaned = redactSensitiveQueryParams(
		redactUrlCredentials(value),
	).replace(CONTROL_CHARACTER_PATTERN, "");
	return {
		text: cleaned.slice(0, maxLength),
		truncated: cleaned.length > maxLength,
	};
}

function sanitizeIdentifier(value: string, maxLength: number): string {
	return redactUrlCredentials(value)
		.replace(CONTROL_CHARACTER_PATTERN, "")
		.slice(0, maxLength);
}

// ---------------------------------------------------------------------------
// Stable id generation (pure, deterministic, host-free)
// ---------------------------------------------------------------------------

const ID_PREFIX = "prov1";

/** Canonical stable-id wire format: `prov1_` + 16 lowercase hex digits. */
const PROVENANCE_ID_PATTERN = /^prov1_[0-9a-f]{16}$/;

/**
 * Pure predicate over untrusted strings (e.g. `provenanceRefs` on Profile
 * nodes and metadata claims, RFC-3302 Story B): does the value match the
 * canonical stable-id format minted by {@link computeProvenanceId}?
 */
export function isValidProvenanceId(value: string): boolean {
	return PROVENANCE_ID_PATTERN.test(value);
}

/** Round a byte into the two running FNV-1a states. */
function hashRound(state: [number, number], byte: number): void {
	// FNV-1a 32-bit (two independent seeds); >>> 0 keeps states unsigned.
	state[0] = ((state[0] ^ byte) * 0x01000193) >>> 0;
	state[1] = ((state[1] ^ ((byte + 0x9d) & 0xff)) * 0x01000193) >>> 0;
}

function hashString(state: [number, number], value: string): void {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		hashRound(state, code & 0xff);
		hashRound(state, (code >>> 8) & 0xff);
	}
	// Separator so ('ab','c') and ('a','bc') never collide.
	hashRound(state, 0x1f);
}

/**
 * Deterministic stable id for one semantic key. Pure — no host `crypto`, no
 * randomness — so the same entry always maps to the same id across runs and
 * processes. Collision risk within one store's budget is negligible (64 bits
 * of FNV-1a state) and a collision would only merge two identical-looking
 * claims, never corrupt the store.
 */
export function computeProvenanceId(semanticKey: string): string {
	const state: [number, number] = [0x811c9dc5, 0x01935913];
	hashString(state, semanticKey);
	const [a, b] = state;
	return `${ID_PREFIX}_${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

// ---------------------------------------------------------------------------
// Canonical entry construction
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null) return false;
	try {
		return !Array.isArray(value);
	} catch {
		return false;
	}
}

function validationError(
	reason: ProvenanceValidationError["reason"],
	field?: string,
): { ok: false; error: ProvenanceValidationError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {}),
		}),
	};
}

type FieldResult =
	| { readonly ok: true; readonly value: string | undefined }
	| {
			readonly ok: false;
			readonly error: { ok: false; error: ProvenanceValidationError };
	  };

function readString(
	record: Record<string, unknown>,
	field: string,
): FieldResult {
	const raw = record[field];
	if (raw === undefined) return { ok: true, value: undefined };
	if (typeof raw !== "string")
		return { ok: false, error: validationError("wrong-type", field) };
	return { ok: true, value: raw };
}

/**
 * Build one canonical, deep-frozen {@link ProvenanceEntry} from an `unknown`
 * input. Total: rejects (never throws) on non-objects, undeclared fields
 * (which covers `stack`, `cause`, DOM nodes, and arbitrary object bodies),
 * wrong types, and unknown enum values. Strings are sanitized and truncated,
 * never rejected for length.
 */
export function createCanonicalProvenanceEntry(
	input: unknown,
): ProvenanceEntryResult {
	try {
		if (!isRecord(input)) return validationError("not-an-object");

		for (const key of Object.keys(input)) {
			if (!DECLARED_FIELDS.has(key))
				return validationError("undeclared-field", key);
		}

		const source = input["source"];
		if (typeof source !== "string" || !PROVENANCE_SOURCES.has(source)) {
			return validationError("unknown-source", "source");
		}
		const stage = input["stage"];
		if (typeof stage !== "string" || !PROVENANCE_STAGES.has(stage)) {
			return validationError("unknown-stage", "stage");
		}
		const status = input["status"];
		if (typeof status !== "string" || !PROVENANCE_STATUSES.has(status)) {
			return validationError("unknown-status", "status");
		}

		const ruleId = readString(input, "ruleId");
		if (!ruleId.ok) return ruleId.error;
		const handlerId = readString(input, "handlerId");
		if (!handlerId.ok) return handlerId.error;
		const selector = readString(input, "selector");
		if (!selector.ok) return selector.error;

		// Location
		const rawLocation = input["location"];
		let location: ProvenanceLocation | undefined;
		if (rawLocation !== undefined) {
			if (!isRecord(rawLocation))
				return validationError("wrong-type", "location");
			const kind = rawLocation["kind"];
			const value = rawLocation["value"];
			if (
				typeof kind !== "string" ||
				!PROVENANCE_LOCATION_KINDS.has(kind)
			) {
				return validationError("wrong-type", "location.kind");
			}
			if (typeof value !== "string")
				return validationError("wrong-type", "location.value");
			const sanitized = sanitizeSummary(
				value,
				MAX_PROVENANCE_LOCATION_LENGTH,
			);
			location = Object.freeze({
				kind: kind as ProvenanceLocation["kind"],
				value: sanitized.text,
			});
		}

		// Evidence
		const rawEvidence = input["evidence"];
		let evidence: ProvenanceEvidence[] | undefined;
		if (rawEvidence !== undefined) {
			if (!Array.isArray(rawEvidence))
				return validationError("wrong-type", "evidence");
			if (rawEvidence.length > MAX_PROVENANCE_EVIDENCE_ITEMS) {
				return validationError("too-many-evidence", "evidence");
			}
			evidence = [];
			for (const item of rawEvidence) {
				if (!isRecord(item))
					return validationError("wrong-type", "evidence");
				const kind = item["kind"];
				const summary = item["summary"];
				if (
					typeof kind !== "string" ||
					!PROVENANCE_EVIDENCE_KINDS.has(kind)
				) {
					return validationError("wrong-type", "evidence.kind");
				}
				if (typeof summary !== "string")
					return validationError("wrong-type", "evidence.summary");
				if (item["truncated"] !== undefined && typeof item["truncated"] !== "boolean")
					return validationError("wrong-type", "evidence.truncated");
				const sanitized = sanitizeSummary(
					summary,
					MAX_PROVENANCE_EVIDENCE_LENGTH,
				);
				evidence.push(
					Object.freeze({
						kind: kind as ProvenanceEvidence["kind"],
						summary: sanitized.text,
						// Revalidating an already bounded entry must preserve its id.
						truncated: item["truncated"] === true || sanitized.truncated,
					}),
				);
			}
		}

		const entryWithoutId = {
			kind: "provenance" as const,
			source: source as ProvenanceSource,
			stage: stage as DiagnosticStage,
			status: status as RecoveryStatus,
			...(ruleId.value !== undefined
				? {
						ruleId: sanitizeIdentifier(
							ruleId.value,
							MAX_PROVENANCE_IDENTIFIER_LENGTH,
						),
					}
				: {}),
			...(handlerId.value !== undefined
				? {
						handlerId: sanitizeIdentifier(
							handlerId.value,
							MAX_PROVENANCE_IDENTIFIER_LENGTH,
						),
					}
				: {}),
			...(selector.value !== undefined
				? {
						selector: sanitizeIdentifier(
							selector.value,
							MAX_PROVENANCE_SELECTOR_LENGTH,
						),
					}
				: {}),
			...(location !== undefined ? { location } : {}),
			...(evidence !== undefined
				? { evidence: Object.freeze(evidence) }
				: {}),
		};

		const id = computeProvenanceId(serializeCanonicalKey(entryWithoutId));
		return {
			ok: true,
			value: deepFreeze({ id, ...entryWithoutId }) as ProvenanceEntry,
		};
	} catch {
		return validationError("wrong-type");
	}
}

/**
 * Canonical, order-stable serialization of an entry's semantic key (id
 * excluded). Two inputs with the same canonical key are the same provenance
 * claim and deduplicate to one entry.
 */
function serializeCanonicalKey(entry: Omit<ProvenanceEntry, "id">): string {
	const key: Record<string, unknown> = {
		kind: entry.kind,
		source: entry.source,
		stage: entry.stage,
		status: entry.status,
		ruleId: entry.ruleId ?? "",
		handlerId: entry.handlerId ?? "",
		selector: entry.selector ?? "",
		location:
			entry.location === undefined
				? ""
				: `${entry.location.kind}:${entry.location.value}`,
		evidence:
			entry.evidence === undefined
				? ""
				: entry.evidence
						.map(
							(e) =>
								`${e.kind}=${e.summary}(${e.truncated ? 1 : 0})`,
						)
						.join("|"),
	};
	return JSON.stringify(key);
}

// ---------------------------------------------------------------------------
// Dedup store
// ---------------------------------------------------------------------------

/** The provenance store port: record, resolve, snapshot. */
export interface ProvenanceStore {
	/**
	 * Record one provenance claim. Identical semantic keys return the
	 * existing entry's id (`deduplicated: true`) and keep its first-seen
	 * position. Invalid inputs (DOM objects, undeclared fields, wrong types)
	 * and new keys beyond {@link MAX_PROVENANCE_ENTRIES} are rejected — never
	 * thrown — and counted in `invalidCount`.
	 */
	record(input: unknown): ProvenanceRecordResult;
	/** Resolve one stable id to its canonical entry, if present. */
	get(id: string): ProvenanceEntry | undefined;
	/** Whether an id is present in the store. */
	has(id: string): boolean;
	/** Frozen snapshot of entries in first-seen order. */
	snapshot(): readonly ProvenanceEntry[];
	/** Number of distinct entries. */
	size(): number;
	/** Number of inputs rejected by validation or the entry budget. */
	invalidCount(): number;
}

/**
 * Creates the provenance store.
 *
 * Pure and stateful only in its own captured storage; safe to construct once
 * per pipeline run. Dedup is keyed by the canonical semantic key, so nodes
 * and metadata claims (Story B) reference stable ids without duplicating
 * history.
 */
export function createProvenanceStore(): ProvenanceStore {
	const byKey = new Map<string, string>(); // semantic key -> id
	const byId = new Map<string, ProvenanceEntry>();
	let invalid = 0;

	function reject(
		reason: ProvenanceValidationError["reason"],
		field?: string,
	): ProvenanceRecordResult {
		invalid += 1;
		return {
			ok: false,
			error: Object.freeze({
				reason,
				...(field !== undefined ? { field } : {}),
			}),
		};
	}

	return {
		record(input) {
			const result = createCanonicalProvenanceEntry(input);
			if (!result.ok) {
				invalid += 1;
				return { ok: false, error: result.error };
			}
			const entry = result.value;
			const key = serializeCanonicalKey(entry);
			const existingId = byKey.get(key);
			if (existingId !== undefined) {
				return { ok: true, id: existingId, deduplicated: true };
			}
			if (byId.size >= MAX_PROVENANCE_ENTRIES) {
				return reject("budget-exhausted");
			}
			byKey.set(key, entry.id);
			byId.set(entry.id, entry);
			return { ok: true, id: entry.id, deduplicated: false };
		},
		get: (id) => byId.get(id),
		has: (id) => byId.has(id),
		snapshot: () => Object.freeze(Array.from(byId.values())),
		size: () => byId.size,
		invalidCount: () => invalid,
	};
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/**
 * Serialize one entry deterministically. Field order is fixed (`id`, `kind`,
 * `source`, `stage`, `status`, `ruleId`, `handlerId`, `selector`,
 * `location`, `evidence`); optional fields are emitted only when defined.
 * Safe for golden tests.
 */
export function serializeProvenanceEntry(entry: ProvenanceEntry): string {
	return JSON.stringify({
		id: entry.id,
		kind: entry.kind,
		source: entry.source,
		stage: entry.stage,
		status: entry.status,
		...(entry.ruleId !== undefined ? { ruleId: entry.ruleId } : {}),
		...(entry.handlerId !== undefined
			? { handlerId: entry.handlerId }
			: {}),
		...(entry.selector !== undefined ? { selector: entry.selector } : {}),
		...(entry.location !== undefined ? { location: entry.location } : {}),
		...(entry.evidence !== undefined ? { evidence: entry.evidence } : {}),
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
	if (typeof value === "object" && value !== null) {
		for (const key of Object.keys(value)) {
			deepFreeze((value as Record<string, unknown>)[key]);
		}
		return Object.freeze(value);
	}
	return value;
}
