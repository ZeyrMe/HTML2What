/**
 * Unknown-catch-value mapper: thrown values -> immutable terminal
 * `PipelineFailure` (RFC-3301 Story B).
 *
 * This is the single error boundary of the successor engine for *unexpected*
 * throwables. Every `catch (cause: unknown)` at a pipeline error boundary
 * funnels through {@link mapThrownToPipelineFailure} instead of inspecting
 * `err.message` or rethrowing raw values, so callers always receive a stable,
 * frozen failure envelope whose programmatic fields come exclusively from the
 * Story A catalog (`code`, `severity`, `recoverable`, `stage`) plus a closed
 * `details` schema (`causeKind`, optional `attemptId`).
 *
 * Story B boundary (what lives here, and what deliberately does not):
 * - Lives here: classifying any thrown value (`Error`, string, plain object,
 *   array, null/undefined, other primitives, symbol/function) into a closed
 *   `causeKind`; deriving a bounded human-facing `message`; retaining the
 *   original value as the non-serializable `cause` reference; producing and
 *   deterministically serializing the terminal `PipelineFailure`.
 * - Does NOT live here: recoverable diagnostics (those are emitted by the
 *   pipeline itself through the catalog, never by catching exceptions — an
 *   exception that reaches this boundary is terminal by definition);
 *   deduplication/aggregation and the canonical removal snapshot
 *   projection (Story C); per-site or per-stage recovery decisions.
 *
 * Privacy/serialization rules (RFC-3301 acceptance):
 * - `cause` is retained by reference for in-memory diagnostics (callers may
 *   rethrow it or inspect it), but {@link serializePipelineFailure} never
 *   emits it, nor `stack`, `cause` chains, or any object body.
 * - `message` is bounded ({@link MAX_FAILURE_MESSAGE_LENGTH}), stripped of
 *   control characters, and is human-facing text only — program logic must
 *   branch on `code`/`details`, never on `message`.
 * - The serialization has a fixed field order and excludes `message` and
 *   `cause`, so it is safe for golden tests and for persistence.
 *
 * Module constraints:
 * - Pure and DOM-free: no imports beyond the Story A catalog, no host
 *   globals, no clock, no logger. Never throws: every input maps to exactly
 *   one output (no swallowed exceptions, no `catch (err: any)`).
 */

import {
	getDiagnosticDefinition,
	validateDiagnosticDetails,
	type DiagnosticCode,
	type DiagnosticDetails,
	type DiagnosticStage
} from './catalog';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * The orchestrator error boundaries a throwable can be caught at. `source`
 * covers input-source resolution (mapped to the catalog's `parse` stage);
 * the five stage names map to their like-named failure codes.
 */
export type FailureBoundary = 'source' | 'find' | 'recover' | 'filter' | 'normalize' | 'export';

/** Closed set of terminal failure codes produced by this mapper. */
export type PipelineFailureCode =
	| 'PIPELINE_SOURCE_FAILED'
	| 'PIPELINE_FIND_FAILED'
	| 'PIPELINE_RECOVER_FAILED'
	| 'PIPELINE_FILTER_FAILED'
	| 'PIPELINE_NORMALIZE_FAILED'
	| 'PIPELINE_EXPORT_FAILED';

/**
 * Closed classification of a thrown value's *shape*. This is the stable,
 * programmatic description of the catch value — never its text.
 */
export type ThrownValueKind =
	| 'error'
	| 'string'
	| 'number'
	| 'boolean'
	| 'bigint'
	| 'symbol'
	| 'function'
	| 'array'
	| 'object'
	| 'null'
	| 'undefined';

/** Immutable terminal failure envelope produced by this mapper. */
export interface PipelineFailure {
	readonly kind: 'pipeline-failure';
	readonly code: PipelineFailureCode;
	/** Catalog-defined stage for `code`; always matches the boundary. */
	readonly stage: DiagnosticStage;
	/** Terminal by definition: an exception that reached an error boundary. */
	readonly severity: 'error';
	readonly recoverable: false;
	readonly boundary: FailureBoundary;
	/** Orchestrator attempt id, when the boundary knows it. */
	readonly attemptId?: string;
	/** Bounded human-facing description. Not a stable interface. */
	readonly message: string;
	/** Closed `details` schema, validated against the catalog. Frozen. */
	readonly details: DiagnosticDetails;
	/**
	 * The original thrown value, retained by reference for upstream
	 * diagnostics and rethrowing. Never serialized by this module.
	 */
	readonly cause: unknown;
}

/** Options accepted by {@link mapThrownToPipelineFailure}. */
export interface MapThrownOptions {
	/** Orchestrator attempt id of the failed attempt, when known. */
	readonly attemptId?: string;
}

/** Maximum length of a failure `message`; longer messages are truncated. */
export const MAX_FAILURE_MESSAGE_LENGTH = 512;

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** Read a string property from an untrusted throwable without invoking a throwing getter twice. */
function readStringProperty(value: Record<string, unknown>, key: string): string | undefined {
	try {
		const property = value[key];
		return typeof property === 'string' ? property : undefined;
	} catch {
		return undefined;
	}
}

/** `instanceof` can itself execute proxy traps, so keep classification total. */
function isErrorInstance(value: unknown): boolean {
	try {
		return value instanceof Error;
	} catch {
		return false;
	}
}

/** `Array.isArray` throws for a revoked proxy; unknown throwables may include one. */
function isArrayInstance(value: unknown): boolean {
	try {
		return Array.isArray(value);
	} catch {
		return false;
	}
}

/**
 * Classify any thrown value into the closed {@link ThrownValueKind} set.
 * Pure, total, and never throwing. Plain objects that structurally look like
 * an `Error` (string `message` plus string `name`) classify as `'error'` so
 * cross-realm error objects behave like local `Error` instances.
 */
export function classifyThrownValue(cause: unknown): ThrownValueKind {
	if (isErrorInstance(cause)) {
		return 'error';
	}
	switch (typeof cause) {
		case 'string':
			return 'string';
		case 'number':
			return 'number';
		case 'boolean':
			return 'boolean';
		case 'bigint':
			return 'bigint';
		case 'symbol':
			return 'symbol';
		case 'function':
			return 'function';
		case 'undefined':
			return 'undefined';
		case 'object': {
			if (cause === null) {
				return 'null';
			}
			if (isArrayInstance(cause)) {
				return 'array';
			}
			const record = cause as Record<string, unknown>;
			if (readStringProperty(record, 'message') !== undefined && readStringProperty(record, 'name') !== undefined) {
				return 'error';
			}
			return 'object';
		}
	}
}

// ---------------------------------------------------------------------------
// Bounded human message
// ---------------------------------------------------------------------------

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function boundMessage(raw: string): string {
	const cleaned = raw.replace(CONTROL_CHARACTER_PATTERN, '');
	return cleaned.length > MAX_FAILURE_MESSAGE_LENGTH
		? cleaned.slice(0, MAX_FAILURE_MESSAGE_LENGTH)
		: cleaned;
}

/** Deterministic placeholder when a thrown value carries no readable text. */
const OBJECT_MESSAGE = 'thrown object without readable message';
const NULL_MESSAGE = 'thrown null';
const UNDEFINED_MESSAGE = 'thrown undefined';

/**
 * Derive a bounded human-facing message from any thrown value. Never throws
 * and never includes `stack`, nested `cause` chains, or object bodies — only
 * the value's own top-level `message` (for error-shaped values) or its
 * primitive string form.
 */
export function describeThrownValue(cause: unknown): string {
	if (isErrorInstance(cause)) {
		const record = isRecord(cause) ? cause : {};
		const message = readStringProperty(record, 'message');
		const name = readStringProperty(record, 'name');
		return boundMessage(message && message.length > 0 ? message : name ?? OBJECT_MESSAGE);
	}
	switch (typeof cause) {
		case 'string':
			return boundMessage(cause.length > 0 ? cause : 'thrown empty string');
		case 'number':
		case 'boolean':
		case 'bigint':
		case 'symbol':
		case 'function':
			try {
				return boundMessage(String(cause));
			} catch {
				return OBJECT_MESSAGE;
			}
		case 'undefined':
			return UNDEFINED_MESSAGE;
		case 'object': {
			if (cause === null) {
				return NULL_MESSAGE;
			}
			if (isArrayInstance(cause)) {
				return OBJECT_MESSAGE;
			}
			if (!isRecord(cause)) {
				return OBJECT_MESSAGE;
			}
			// Error-shaped plain objects (cross-realm errors) reuse their message.
			const message = readStringProperty(cause, 'message');
			if (message !== undefined && message.length > 0) {
				return boundMessage(message);
			}
			return OBJECT_MESSAGE;
		}
	}
}

// ---------------------------------------------------------------------------
// Boundary -> code
// ---------------------------------------------------------------------------

const BOUNDARY_CODES: Readonly<Record<FailureBoundary, PipelineFailureCode>> = Object.freeze({
	source: 'PIPELINE_SOURCE_FAILED',
	find: 'PIPELINE_FIND_FAILED',
	recover: 'PIPELINE_RECOVER_FAILED',
	filter: 'PIPELINE_FILTER_FAILED',
	normalize: 'PIPELINE_NORMALIZE_FAILED',
	export: 'PIPELINE_EXPORT_FAILED'
} as const);

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

/**
 * Map any caught value at `boundary` to a frozen terminal
 * {@link PipelineFailure}.
 *
 * Total function: never throws and never swallows the exception — the
 * original value is retained as `cause` so callers can rethrow or inspect
 * it. All programmatic fields (`code`, `stage`, `severity`, `recoverable`)
 * come from the Story A catalog; `details` is validated against the code's
 * closed schema. Unexpected-exception failures are always terminal
 * (`recoverable: false`); recoverable conditions are expressed as catalog
 * diagnostics emitted by the pipeline, not by this boundary.
 */
export function mapThrownToPipelineFailure(
	cause: unknown,
	boundary: FailureBoundary,
	options: MapThrownOptions = {}
): PipelineFailure {
	const code = BOUNDARY_CODES[boundary];
	const definition = getDiagnosticDefinition(code);
	if (definition === undefined) {
		// Defensive only: BOUNDARY_CODES is a closed record over the catalog.
		throw new Error(`No diagnostic definition for failure code: ${code}`);
	}

	const causeKind = classifyThrownValue(cause);
	const detailInput: Record<string, string> = { causeKind };
	if (options.attemptId !== undefined) {
		detailInput['attemptId'] = options.attemptId;
	}
	const validated = validateDiagnosticDetails(code, detailInput);
	const details: DiagnosticDetails = validated.ok
		? validated.value
		: Object.freeze({ causeKind });

	const failure: PipelineFailure = Object.freeze({
		kind: 'pipeline-failure',
		code,
		stage: definition.stage,
		severity: 'error',
		recoverable: false,
		boundary,
		attemptId: options.attemptId,
		message: describeThrownValue(cause),
		details,
		cause
	});
	return failure;
}

/** Codes recognized by {@link isPipelineFailure}; derived from {@link BOUNDARY_CODES}. */
const FAILURE_CODES: ReadonlySet<string> = new Set<string>(Object.values(BOUNDARY_CODES));

/** Type guard narrowing `unknown` to {@link PipelineFailure}. */
export function isPipelineFailure(value: unknown): value is PipelineFailure {
	if (!isRecord(value) || readStringProperty(value, 'kind') !== 'pipeline-failure') {
		return false;
	}
	const code = readStringProperty(value, 'code');
	return code !== undefined && FAILURE_CODES.has(code);
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

/**
 * Serialize one failure deterministically.
 *
 * Fixed field order: `code`, `severity`, `recoverable`, `stage`, `boundary`,
 * `attemptId` (only when defined), `details`. `message` and `cause` are
 * deliberately excluded: `message` is not a stable interface and `cause`
 * may carry stacks, secrets, or DOM handles. Safe for golden tests.
 */
export function serializePipelineFailure(failure: PipelineFailure): string {
	const payload: Record<string, unknown> = {
		code: failure.code,
		severity: failure.severity,
		recoverable: failure.recoverable,
		stage: failure.stage,
		boundary: failure.boundary
	};
	if (failure.attemptId !== undefined) {
		payload['attemptId'] = failure.attemptId;
	}
	payload['details'] = { ...failure.details };
	return JSON.stringify(payload);
}

// Re-export for callers that treat failure codes as generic diagnostic codes.
export type { DiagnosticCode };
