/**
 * Diagnostic aggregator: deduplication by stable key and count accumulation
 * (RFC-3301 Story C).
 *
 * Aggregates diagnostics keyed by `code` + `location` + optional `handler`
 * into deep-frozen, serializable records with a `count`. The first-seen
 * order is preserved and repeats of an existing key only grow its `count`,
 * so the aggregated output is deterministic and safe for golden tests.
 *
 * Story C boundary:
 * - Lives here: the aggregation key, count accumulation, first-seen
 *   ordering, the entry budget, stable serialization of one aggregated
 *   record, and the projection of legacy removal snapshots into catalog
 *   diagnostics (`PIPELINE_REMOVAL_RECORDED`).
 * - Does NOT live here: catching/mapping thrown values (Story B), DOM
 *   description of removal targets (RFC-2203 removal sink), or any decision
 *   based on human-facing `message` text.
 *
 * Privacy rules (RFC-3301 acceptance — default diagnostics never carry
 * full content, DOM nodes, stacks, causes, or URL credentials):
 * - Every record is validated against the Story A catalog's closed
 *   `details` schema (`validateDiagnosticDetails`): undeclared fields are
 *   rejected, strings are bounded and control-character-free. No arbitrary
 *   details can enter an aggregate.
 * - Locations are created through {@link createDiagnosticLocation}
 *   (truncated, control-character-free) and callers pass credential-free
 *   summaries only (the RFC-2203 removal path is already redacted).
 * - No DOM nodes, stacks, or thrown values are ever accepted here: inputs
 *   are plain data (`code`/`location`/`details`/`handler`).
 * - Records that fail validation are ignored (counted in `invalidCount`)
 *   rather than throwing — aggregation is total, mirroring the error
 *   mapper's never-throw rule.
 *
 * Module constraints:
 * - Pure and DOM-free: imports only the Story A catalog; no host globals,
 *   no clock, no logger; never throws on user-shaped input.
 * - All emitted values are deep-frozen and serializable.
 */

import {
	createDiagnosticLocation,
	getDiagnosticDefinition,
	validateDiagnosticDetails,
	type DiagnosticCode,
	type DiagnosticDetails,
	type DiagnosticLocation,
	type DiagnosticSeverity,
	type DiagnosticStage
} from './catalog';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Input shape accepted by {@link DiagnosticAggregator.record}. */
export interface DiagnosticInput {
	readonly code: DiagnosticCode;
	/** Where the diagnostic happened (already credential-free). */
	readonly location?: DiagnosticLocation;
	/** Raw details; validated against the code's closed schema. */
	readonly details?: unknown;
	/** Optional identity of the emitting handler, part of the dedup key. */
	readonly handler?: string;
}

/**
 * One aggregated diagnostic record: a validated diagnostic plus its repeat
 * `count`, in first-seen order. Deep-frozen and serializable.
 */
export interface DiagnosticAggregate {
	readonly code: DiagnosticCode;
	readonly severity: DiagnosticSeverity;
	readonly recoverable: boolean;
	readonly stage: DiagnosticStage;
	readonly location?: DiagnosticLocation;
	readonly details: DiagnosticDetails;
	readonly handler?: string;
	/** Number of times this code/location/handler key was recorded. */
	readonly count: number;
}

/** The aggregator port: record, snapshot, introspection. */
export interface DiagnosticAggregator {
	/**
	 * Record one diagnostic occurrence. Invalid inputs (unknown code,
	 * schema-invalid details) are ignored and counted in `invalidCount`.
	 * New keys beyond {@link MAX_AGGREGATED_DIAGNOSTICS} are ignored.
	 */
	record(input: DiagnosticInput): void;
	/** Frozen snapshot of aggregated records in first-seen order. */
	snapshot(): readonly DiagnosticAggregate[];
	/** Number of distinct aggregated keys. */
	size(): number;
	/** Total occurrences recorded across all keys (sum of counts). */
	totalCount(): number;
	/** Number of records rejected by validation or the entry budget. */
	invalidCount(): number;
}

/**
 * Maximum number of distinct aggregated diagnostic keys. Bounds memory and
 * snapshot cost on pathological pages; once reached, new keys are ignored
 * while existing keys keep accumulating counts.
 */
export const MAX_AGGREGATED_DIAGNOSTICS = 500;

/** Bound handler ids because they participate in keys and are exposed in debug output. */
export const MAX_HANDLER_LENGTH = 256;

/** Separator for the dedup key; cannot appear in catalog-safe field values. */
const KEY_SEPARATOR = '\u0000';
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const LOCATION_KINDS = new Set<DiagnosticLocation['kind']>([
	'profile-path',
	'dom-path',
	'source-ref'
]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isDiagnosticCode(value: unknown): value is DiagnosticCode {
	return typeof value === 'string' && getDiagnosticDefinition(value) !== undefined;
}

function normalizeLocation(value: unknown): { ok: true; value?: DiagnosticLocation } | { ok: false } {
	if (value === undefined) return { ok: true };
	if (!isRecord(value)) return { ok: false };
	const kind = value['kind'];
	const locationValue = value['value'];
	if (typeof kind !== 'string' || !LOCATION_KINDS.has(kind as DiagnosticLocation['kind'])) {
		return { ok: false };
	}
	if (typeof locationValue !== 'string') return { ok: false };
	return {
		ok: true,
		value: createDiagnosticLocation(kind as DiagnosticLocation['kind'], locationValue)
	};
}

function normalizeHandler(value: unknown): { ok: true; value?: string } | { ok: false } {
	if (value === undefined) return { ok: true };
	if (typeof value !== 'string') return { ok: false };
	const cleaned = value.replace(CONTROL_CHARACTER_PATTERN, '').slice(0, MAX_HANDLER_LENGTH);
	return { ok: true, value: cleaned };
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

function aggregateKey(code: string, locationValue: string | undefined, handler: string | undefined): string {
	return `${code}${KEY_SEPARATOR}${locationValue ?? ''}${KEY_SEPARATOR}${handler ?? ''}`;
}

/**
 * Create one frozen {@link DiagnosticAggregate} from validated parts.
 * Field order is fixed for stable serialization: `code`, `severity`,
 * `recoverable`, `stage`, `location`, `details`, `handler`, `count`.
 */
function createAggregate(input: DiagnosticInput, count: number): DiagnosticAggregate {
	const definition = getDiagnosticDefinition(input.code);
	if (definition === undefined) {
		// Defensive only: `record` already checked the definition.
		throw new Error(`Unknown diagnostic code: ${input.code}`);
	}
	const validated = validateDiagnosticDetails(input.code, input.details);
	if (!validated.ok) {
		// Defensive only: `record` already validated the details.
		throw new Error(`Invalid details for diagnostic code: ${input.code}`);
	}
	const handler = input.handler;
	const aggregate: DiagnosticAggregate = deepFreeze({
		code: input.code,
		severity: definition.severity,
		recoverable: definition.recoverable,
		stage: definition.stage,
		...(input.location !== undefined
			? { location: Object.freeze({ kind: input.location.kind, value: input.location.value }) }
			: {}),
		details: validated.value,
		...(handler !== undefined ? { handler } : {}),
		count
	});
	return aggregate;
}

/**
 * Creates the diagnostic aggregator.
 *
 * Pure and stateful only in its own captured storage; safe to construct once
 * per pipeline run. Repeated records with the same `code` + `location` +
 * `handler` key only grow `count` — the record itself (including its frozen
 * `details` and first-seen position) never changes.
 */
export function createDiagnosticAggregator(): DiagnosticAggregator {
	const entries = new Map<string, DiagnosticAggregate>();
	let total = 0;
	let invalid = 0;

	return {
		record(input) {
			try {
				if (!isRecord(input) || !isDiagnosticCode(input['code'])) {
					invalid += 1;
					return;
				}
				const code = input['code'];
				const validated = validateDiagnosticDetails(code, input['details']);
				if (!validated.ok) {
					invalid += 1;
					return;
				}
				const locationResult = normalizeLocation(input['location']);
				if (!locationResult.ok) {
					invalid += 1;
					return;
				}
				const handlerResult = normalizeHandler(input['handler']);
				if (!handlerResult.ok) {
					invalid += 1;
					return;
				}
				const location = locationResult.value;
				const handler = handlerResult.value;
				const key = aggregateKey(
					code,
					location === undefined ? undefined : `${location.kind}:${location.value}`,
					handler
				);
				const existing = entries.get(key);
				if (existing !== undefined) {
					total += 1;
					entries.set(key, Object.freeze({ ...existing, count: existing.count + 1 }));
					return;
				}
				if (entries.size >= MAX_AGGREGATED_DIAGNOSTICS) {
					invalid += 1;
					return;
				}
				total += 1;
				entries.set(key, createAggregate({ code, location, details: validated.value, handler }, 1));
			} catch {
				invalid += 1;
			}
		},
		snapshot: () => Object.freeze(Array.from(entries.values())),
		size: () => entries.size,
		totalCount: () => total,
		invalidCount: () => invalid
	};
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

/**
 * Serialize one aggregated record deterministically.
 *
 * Field order is fixed and matches {@link DiagnosticAggregate}; `details`
 * keys are emitted in the catalog schema order (via the record's own frozen
 * insertion order). `message` is deliberately excluded (not a stable
 * interface). Safe for golden tests.
 */
export function serializeDiagnosticAggregate(aggregate: DiagnosticAggregate): string {
	return JSON.stringify({
		code: aggregate.code,
		severity: aggregate.severity,
		recoverable: aggregate.recoverable,
		stage: aggregate.stage,
		...(aggregate.location !== undefined ? { location: aggregate.location } : {}),
		details: aggregate.details,
		...(aggregate.handler !== undefined ? { handler: aggregate.handler } : {}),
		count: aggregate.count
	});
}

// ---------------------------------------------------------------------------
// Legacy removal snapshot -> diagnostics projection
// ---------------------------------------------------------------------------

/** Catalog code used for removal diagnostics projected from the legacy sink. */
export const REMOVAL_DIAGNOSTIC_CODE: DiagnosticCode = 'PIPELINE_REMOVAL_RECORDED';

/** Minimal shape needed from the legacy removal snapshot (subset of `DebugRemoval`). */
export interface RemovalSnapshotEntry {
	readonly step: string;
	readonly selector?: string;
	readonly reason?: string;
	readonly path: string;
}

/**
 * Feed a legacy removal snapshot (RFC-2203 sink `snapshot()` output) into an
 * aggregator as `PIPELINE_REMOVAL_RECORDED` diagnostics.
 *
 * Each snapshot entry becomes one record keyed by step/selector/reason with
 * the (already truncated, credential-free) DOM path summary as its
 * `dom-path` location. Entries whose `step`/`selector`/`reason` fail the
 * catalog's closed `details` schema are counted as invalid, never thrown.
 *
 * The snapshot is already element-deduplicated, so counts start at 1 per
 * entry; the aggregator still applies its own key dedup and budget.
 */
export function aggregateRemovalSnapshot(
	aggregator: DiagnosticAggregator,
	removals: readonly RemovalSnapshotEntry[]
): void {
	for (const removal of removals) {
		aggregator.record({
			code: REMOVAL_DIAGNOSTIC_CODE,
			location: createDiagnosticLocation('dom-path', removal.path),
			details: {
				step: removal.step,
				...(removal.selector !== undefined ? { selector: removal.selector } : {}),
				...(removal.reason !== undefined ? { reason: removal.reason } : {})
			}
		});
	}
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
