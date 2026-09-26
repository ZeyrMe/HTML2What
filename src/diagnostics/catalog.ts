/**
 * Diagnostic catalog (RFC-3301 Story A).
 *
 * The single source of truth for diagnostic codes emitted by the successor
 * engine. Every diagnostic carries a stable `code`, a `severity`
 * (info/warning/error), an explicit `recoverable` flag, a `stage`, and a
 * closed `details` schema. Messages are human-facing default text only —
 * program logic must branch on `code` and `details`, never on message text
 * (RFC-3301 acceptance).
 *
 * What lives here (Story A):
 * - the type vocabulary (severity, stage, namespace, code union);
 * - the catalog of definitions as pure, deep-frozen data;
 * - runtime validation of `details` values against a code's schema;
 * - deterministic serialization of one diagnostic record.
 *
 * What deliberately does NOT live here yet (Story B/C boundaries):
 * - mapping thrown values to diagnostics (Story B: error boundary, cause
 *   retention, stack stripping);
 * - deduplication/aggregation by code/location/handler and the canonical
 *   removal snapshot projection (Story C).
 *
 * Module constraints:
 * - Pure and DOM-free: no imports, no DOM types, no clock, no logger, no
 *   host globals (engineering constraints §3.2).
 * - All exported values are deep-frozen; constructors never mutate inputs.
 * - Serialization is schema-stable: fixed field order, `details` keys
 *   emitted in schema order (definition order, not insertion order), and
 *   `message` is intentionally excluded because it is not a stable
 *   interface — only `code`, `severity`, `recoverable`, `stage`,
 *   `location`, and `details` are.
 */

// ---------------------------------------------------------------------------
// Core vocabulary
// ---------------------------------------------------------------------------

/** Diagnostic severity. Terminal-ness is expressed by `recoverable`, not severity. */
export type DiagnosticSeverity = 'info' | 'warning' | 'error';

/**
 * Pipeline stage a diagnostic belongs to. Extends the successor stage names
 * (`find`/`recover`/`filter`/`normalize`/`export` from RFC-2201) with the
 * cross-cutting `parse`, `profile`, and `security` boundaries.
 */
export type DiagnosticStage =
	| 'parse'
	| 'find'
	| 'recover'
	| 'filter'
	| 'normalize'
	| 'profile'
	| 'security'
	| 'export';

/** Code namespace; groups codes by owning domain (RFC-3301). */
export type DiagnosticNamespace = 'PIPELINE' | 'PROFILE' | 'NORMALIZE' | 'SECURITY';

/** Closed set of pipeline-domain diagnostic codes. */
export type PipelineDiagnosticCode =
	| 'PIPELINE_CONTENT_NOT_FOUND'
	| 'PIPELINE_CONTENT_FALLBACK'
	| 'PIPELINE_EXTRACTOR_APPLIED'
	| 'PIPELINE_ASYNC_FETCH_FAILED'
	| 'PIPELINE_REMOVAL_RECORDED'
	| 'PIPELINE_SOURCE_FAILED'
	| 'PIPELINE_FIND_FAILED'
	| 'PIPELINE_RECOVER_FAILED'
	| 'PIPELINE_FILTER_FAILED'
	| 'PIPELINE_NORMALIZE_FAILED'
	| 'PIPELINE_EXPORT_FAILED';

/** Closed set of Profile-domain diagnostic codes. */
export type ProfileDiagnosticCode =
	| 'PROFILE_VALIDATION_FAILED'
	| 'PROFILE_SCHEMA_UNSUPPORTED'
	| 'PROFILE_NODE_ISSUE'
	| 'PROFILE_RESOURCE_URL_REJECTED';

/** Closed set of normalization-domain diagnostic codes. */
export type NormalizeDiagnosticCode =
	| 'NORMALIZE_FOOTNOTE_ADOPTED'
	| 'NORMALIZE_FOOTNOTE_DANGLING'
	| 'NORMALIZE_FOOTNOTE_DUPLICATE'
	| 'NORMALIZE_HEADING_LEVEL_ADJUSTED'
	| 'NORMALIZE_CODE_BLOCK_WRAPPED'
	| 'NORMALIZE_MATH_CONVERSION_FAILED'
	| 'NORMALIZE_CALLOUT_CONVERTED'
	| 'NORMALIZE_CALLOUT_UNKNOWN_KIND';

/** Closed set of security-domain diagnostic codes. */
export type SecurityDiagnosticCode =
	| 'SECURITY_URL_BLOCKED'
	| 'SECURITY_IFRAME_SRCDOC_REMOVED'
	| 'SECURITY_EVENT_HANDLER_REMOVED'
	| 'SECURITY_ATTRIBUTE_DROPPED';

/** Union of all registered diagnostic codes. Stable public surface. */
export type DiagnosticCode =
	| PipelineDiagnosticCode
	| ProfileDiagnosticCode
	| NormalizeDiagnosticCode
	| SecurityDiagnosticCode;

/** Type of a single `details` field. */
export type DiagnosticDetailFieldType = 'string' | 'number' | 'boolean';

/**
 * Schema of one `details` field. String fields are additionally bounded by
 * {@link MAX_DETAIL_STRING_LENGTH} (or the field's own `maxLength` when
 * smaller) at validation time, so unbounded page-derived text can never
 * enter a diagnostic.
 */
export interface DiagnosticDetailFieldSpec {
	readonly name: string;
	readonly type: DiagnosticDetailFieldType;
	readonly required: boolean;
	/** Upper bound for `string` fields (characters). Must be <= the global cap. */
	readonly maxLength?: number;
}

/** One validated `details` value shape: only declared primitive fields. */
export type DiagnosticDetails = Readonly<Record<string, string | number | boolean>>;

/**
 * A diagnostic definition: pure data. `message` is a mutable, human-facing
 * default and must never be used for programmatic decisions.
 */
export interface DiagnosticDefinition {
	readonly code: DiagnosticCode;
	readonly namespace: DiagnosticNamespace;
	readonly severity: DiagnosticSeverity;
	/** Whether the engine continued past the problem (RFC-3301). */
	readonly recoverable: boolean;
	readonly stage: DiagnosticStage;
	readonly details: readonly DiagnosticDetailFieldSpec[];
	/** Human-facing default message; not stable, not serialized. */
	readonly message: string;
}

/**
 * Where a diagnostic happened. Never holds a node object: `value` is a
 * Profile path (JSON Pointer), a bounded DOM path summary (as produced by
 * the RFC-2203 removal events), or a source reference id.
 */
export interface DiagnosticLocation {
	readonly kind: 'profile-path' | 'dom-path' | 'source-ref';
	readonly value: string;
}

// ---------------------------------------------------------------------------
// Catalog tables (authored per namespace; the Record types guarantee that
// every declared code has exactly one entry and no undeclared entry exists)
// ---------------------------------------------------------------------------

const PIPELINE_ENTRIES: Readonly<
	Record<PipelineDiagnosticCode, Omit<DiagnosticDefinition, 'code' | 'namespace'>>
> = {
	PIPELINE_CONTENT_NOT_FOUND: {
		severity: 'error',
		recoverable: false,
		stage: 'find',
		details: [],
		message: 'No main content element could be located in the source document.'
	},
	PIPELINE_CONTENT_FALLBACK: {
		severity: 'info',
		recoverable: true,
		stage: 'find',
		details: [{ name: 'selector', type: 'string', required: true }],
		message: 'Content detection fell back to a secondary candidate.'
	},
	PIPELINE_EXTRACTOR_APPLIED: {
		severity: 'info',
		recoverable: true,
		stage: 'find',
		details: [{ name: 'extractorType', type: 'string', required: true }],
		message: 'A site-specific extractor produced the content.'
	},
	PIPELINE_ASYNC_FETCH_FAILED: {
		severity: 'warning',
		recoverable: true,
		stage: 'recover',
		details: [{ name: 'source', type: 'string', required: true }],
		message:
			'An auxiliary fetch performed during recovery failed; extraction continued with local content.'
	},
	PIPELINE_REMOVAL_RECORDED: {
		severity: 'info',
		recoverable: true,
		stage: 'filter',
		details: [
			{ name: 'step', type: 'string', required: true },
			{ name: 'selector', type: 'string', required: false },
			{ name: 'reason', type: 'string', required: false }
		],
		message: 'A non-content element was removed during filtering.'
	},
	// RFC-3301 Story B: terminal failure codes emitted by the unknown-catch
	// value mapper (`src/diagnostics/error-mapper.ts`). One code per error
	// boundary so the catalog's fixed `stage` is always exact; `causeKind`
	// classifies the thrown value shape (never its text) and `attemptId`
	// identifies the failed orchestrator attempt when known.
	PIPELINE_SOURCE_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'parse',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'A pipeline input source failed and no fallback source remained.'
	},
	PIPELINE_FIND_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'find',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'The find stage failed with an unhandled error.'
	},
	PIPELINE_RECOVER_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'recover',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'The recover stage failed with an unhandled error.'
	},
	PIPELINE_FILTER_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'filter',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'The filter stage failed with an unhandled error.'
	},
	PIPELINE_NORMALIZE_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'normalize',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'The normalize stage failed with an unhandled error.'
	},
	PIPELINE_EXPORT_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'export',
		details: [
			{ name: 'causeKind', type: 'string', required: true },
			{ name: 'attemptId', type: 'string', required: false }
		],
		message: 'The export stage failed with an unhandled error.'
	}
};

const PROFILE_ENTRIES: Readonly<
	Record<ProfileDiagnosticCode, Omit<DiagnosticDefinition, 'code' | 'namespace'>>
> = {
	PROFILE_VALIDATION_FAILED: {
		severity: 'error',
		recoverable: false,
		stage: 'profile',
		details: [
			{ name: 'issueCode', type: 'string', required: true },
			{ name: 'path', type: 'string', required: true }
		],
		message: 'The constructed Profile failed schema validation.'
	},
	PROFILE_SCHEMA_UNSUPPORTED: {
		severity: 'error',
		recoverable: false,
		stage: 'profile',
		details: [
			{ name: 'major', type: 'number', required: true },
			{ name: 'minor', type: 'number', required: true }
		],
		message: 'The Profile carries a schema version this engine cannot consume.'
	},
	PROFILE_NODE_ISSUE: {
		severity: 'warning',
		recoverable: true,
		stage: 'profile',
		details: [
			{ name: 'nodeId', type: 'string', required: true },
			{ name: 'issueCode', type: 'string', required: true }
		],
		message: 'A Profile node was constructed with a recoverable issue.'
	},
	PROFILE_RESOURCE_URL_REJECTED: {
		severity: 'warning',
		recoverable: true,
		stage: 'profile',
		details: [
			{ name: 'index', type: 'number', required: true },
			{ name: 'urlCode', type: 'string', required: true }
		],
		message: 'A resource URL was rejected during normalization and dropped from the registry.'
	}
};

const NORMALIZE_ENTRIES: Readonly<
	Record<NormalizeDiagnosticCode, Omit<DiagnosticDefinition, 'code' | 'namespace'>>
> = {
	NORMALIZE_FOOTNOTE_ADOPTED: {
		severity: 'info',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'footnoteId', type: 'string', required: true }],
		message: 'An external footnote block was adopted into the content.'
	},
	NORMALIZE_FOOTNOTE_DANGLING: {
		severity: 'warning',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'refId', type: 'string', required: true }],
		message: 'A footnote reference had no matching footnote definition.'
	},
	NORMALIZE_FOOTNOTE_DUPLICATE: {
		severity: 'warning',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'footnoteId', type: 'string', required: true }],
		message: 'Multiple footnote definitions shared one id; the first in document order was kept.'
	},
	NORMALIZE_HEADING_LEVEL_ADJUSTED: {
		severity: 'info',
		recoverable: true,
		stage: 'normalize',
		details: [
			{ name: 'from', type: 'number', required: true },
			{ name: 'to', type: 'number', required: true }
		],
		message: 'A heading level was adjusted during standardization.'
	},
	NORMALIZE_CODE_BLOCK_WRAPPED: {
		severity: 'info',
		recoverable: true,
		stage: 'normalize',
		details: [],
		message: 'Loose preformatted content was wrapped into a code block.'
	},
	NORMALIZE_MATH_CONVERSION_FAILED: {
		severity: 'warning',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'direction', type: 'string', required: true }],
		message: 'A MathML/LaTeX conversion failed; the original form was kept.'
	},
	NORMALIZE_CALLOUT_CONVERTED: {
		severity: 'info',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'kind', type: 'string', required: true }],
		message: 'A callout/alert aside was standardized.'
	},
	NORMALIZE_CALLOUT_UNKNOWN_KIND: {
		severity: 'warning',
		recoverable: true,
		stage: 'normalize',
		details: [{ name: 'rawType', type: 'string', required: true }],
		message: 'An unknown callout type was degraded to the note kind.'
	}
};

const SECURITY_ENTRIES: Readonly<
	Record<SecurityDiagnosticCode, Omit<DiagnosticDefinition, 'code' | 'namespace'>>
> = {
	SECURITY_URL_BLOCKED: {
		severity: 'warning',
		recoverable: true,
		stage: 'security',
		details: [
			{ name: 'attribute', type: 'string', required: true },
			{ name: 'scheme', type: 'string', required: true }
		],
		message: 'A URL with a disallowed scheme was stripped from an attribute.'
	},
	SECURITY_IFRAME_SRCDOC_REMOVED: {
		severity: 'info',
		recoverable: true,
		stage: 'security',
		details: [],
		message: 'The srcdoc attribute was removed from an iframe.'
	},
	SECURITY_EVENT_HANDLER_REMOVED: {
		severity: 'info',
		recoverable: true,
		stage: 'security',
		details: [{ name: 'attribute', type: 'string', required: true }],
		message: 'An inline on* event handler attribute was removed.'
	},
	SECURITY_ATTRIBUTE_DROPPED: {
		severity: 'warning',
		recoverable: true,
		stage: 'security',
		details: [{ name: 'attribute', type: 'string', required: true }],
		message: 'An attribute was dropped by the security attribute policy.'
	}
};

function namespaceEntries(
	namespace: DiagnosticNamespace
): Readonly<Record<string, Omit<DiagnosticDefinition, 'code' | 'namespace'>>> {
	switch (namespace) {
		case 'PIPELINE':
			return PIPELINE_ENTRIES;
		case 'PROFILE':
			return PROFILE_ENTRIES;
		case 'NORMALIZE':
			return NORMALIZE_ENTRIES;
		case 'SECURITY':
			return SECURITY_ENTRIES;
	}
}

function composeCatalog(): Readonly<Record<DiagnosticCode, DiagnosticDefinition>> {
	const catalog: Partial<Record<DiagnosticCode, DiagnosticDefinition>> = {};
	for (const namespace of Object.freeze([
		'PIPELINE',
		'PROFILE',
		'NORMALIZE',
		'SECURITY'
	]) as readonly DiagnosticNamespace[]) {
		const entries = namespaceEntries(namespace);
		for (const localCode of Object.keys(entries)) {
			const code = localCode as DiagnosticCode;
			if (!code.startsWith(`${namespace}_`)) {
				throw new Error(`Diagnostic code does not match its namespace: ${code}`);
			}
			const entry = entries[localCode];
			if (entry === undefined) {
				throw new Error(`Missing diagnostic entry: ${code}`);
			}
			if (catalog[code] !== undefined) {
				throw new Error(`Duplicate diagnostic code: ${code}`);
			}
			catalog[code] = deepFreeze({
				code,
				namespace,
				severity: entry.severity,
				recoverable: entry.recoverable,
				stage: entry.stage,
				details: entry.details,
				message: entry.message
			});
		}
	}
	return deepFreeze(catalog) as Readonly<Record<DiagnosticCode, DiagnosticDefinition>>;
}

/** The diagnostic catalog: unique, stable codes mapped to frozen definitions. */
export const DIAGNOSTIC_CATALOG: Readonly<Record<DiagnosticCode, DiagnosticDefinition>> =
	composeCatalog();

/** Sorted (deterministic) list of every registered code. */
export const DIAGNOSTIC_CODES: readonly DiagnosticCode[] = Object.freeze(
	Object.keys(DIAGNOSTIC_CATALOG).sort()
) as readonly DiagnosticCode[];

/** Look up one definition by code. Returns `undefined` for unknown codes. */
export function getDiagnosticDefinition(code: string): DiagnosticDefinition | undefined {
	return DIAGNOSTIC_CATALOG[code as DiagnosticCode];
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

/** Maximum length of a location `value`; longer values are truncated. */
export const MAX_LOCATION_LENGTH = 512;

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Create one frozen {@link DiagnosticLocation}. The value is truncated to
 * {@link MAX_LOCATION_LENGTH} and stripped of control characters; the caller
 * is responsible for passing a credential-free summary (Profile path, DOM
 * path summary, or source reference id) — never a node object or raw URL.
 */
export function createDiagnosticLocation(
	kind: DiagnosticLocation['kind'],
	value: string
): DiagnosticLocation {
	const cleaned = value.replace(CONTROL_CHARACTER_PATTERN, '').slice(0, MAX_LOCATION_LENGTH);
	return Object.freeze({ kind, value: cleaned });
}

// ---------------------------------------------------------------------------
// Details validation
// ---------------------------------------------------------------------------

/** Global cap for any string `details` field (characters). */
export const MAX_DETAIL_STRING_LENGTH = 1024;

/** Discriminated result, mirroring the local `Result` pattern. */
export type DiagnosticDetailsResult =
	| { readonly ok: true; readonly value: DiagnosticDetails }
	| { readonly ok: false; readonly error: DiagnosticDetailsValidationError };

/** Why a `details` value was rejected, with the offending field when known. */
export interface DiagnosticDetailsValidationError {
	readonly code: string;
	readonly field?: string;
	readonly reason:
		| 'unknown-code'
		| 'not-an-object'
		| 'undeclared-field'
		| 'missing-required-field'
		| 'wrong-type'
		| 'string-too-long'
		| 'not-finite-number';
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

function detailsError(error: DiagnosticDetailsValidationError): {
	ok: false;
	error: DiagnosticDetailsValidationError;
} {
	return { ok: false, error: Object.freeze({ ...error }) };
}

/**
 * Validate an unknown `details` value against the schema of `code`.
 *
 * The schema is closed: undeclared fields are rejected, required fields must
 * be present, types must match, numbers must be finite, and strings are
 * bounded by the field's `maxLength` or the global cap. On success the
 * returned value is a frozen record holding exactly the declared fields.
 */
export function validateDiagnosticDetails(
	code: string,
	details: unknown
): DiagnosticDetailsResult {
	const definition = getDiagnosticDefinition(code);
	if (definition === undefined) {
		return detailsError({ code, reason: 'unknown-code' });
	}
	const record = details === undefined ? {} : asRecord(details);
	if (record === undefined) {
		return detailsError({ code, reason: 'not-an-object' });
	}

	const validated: Record<string, string | number | boolean> = {};

	for (const field of definition.details) {
		const has = Object.prototype.hasOwnProperty.call(record, field.name);
		if (!has) {
			if (field.required) {
				return detailsError({ code, field: field.name, reason: 'missing-required-field' });
			}
			continue;
		}
		const raw = record[field.name];
		switch (field.type) {
			case 'string': {
				if (typeof raw !== 'string') {
					return detailsError({ code, field: field.name, reason: 'wrong-type' });
				}
				const limit = Math.min(
					field.maxLength ?? MAX_DETAIL_STRING_LENGTH,
					MAX_DETAIL_STRING_LENGTH
				);
				if (raw.length > limit) {
					return detailsError({ code, field: field.name, reason: 'string-too-long' });
				}
				validated[field.name] = raw.replace(CONTROL_CHARACTER_PATTERN, '');
				break;
			}
			case 'number': {
				if (typeof raw !== 'number') {
					return detailsError({ code, field: field.name, reason: 'wrong-type' });
				}
				if (!Number.isFinite(raw)) {
					return detailsError({ code, field: field.name, reason: 'not-finite-number' });
				}
				validated[field.name] = raw;
				break;
			}
			case 'boolean': {
				if (typeof raw !== 'boolean') {
					return detailsError({ code, field: field.name, reason: 'wrong-type' });
				}
				validated[field.name] = raw;
				break;
			}
		}
	}

	for (const key of Object.keys(record)) {
		if (!definition.details.some(field => field.name === key)) {
			return detailsError({ code, field: key, reason: 'undeclared-field' });
		}
	}

	return { ok: true, value: Object.freeze(validated) };
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/** One diagnostic record ready for serialization. */
export interface DiagnosticRecord {
	readonly code: DiagnosticCode;
	readonly location?: DiagnosticLocation;
	readonly details: DiagnosticDetails;
}

/**
 * Serialize one diagnostic record deterministically.
 *
 * Field order is fixed — `code`, `severity`, `recoverable`, `stage`,
 * `location`, `details` — where `severity`/`recoverable`/`stage` come from
 * the catalog definition (never from the caller) and `details` keys are
 * emitted in schema order. `message` is deliberately excluded: it is
 * human-facing text and not a stable interface. Safe for golden tests.
 */
export function serializeDiagnostic(record: DiagnosticRecord): string {
	const definition = getDiagnosticDefinition(record.code);
	if (definition === undefined) {
		throw new Error(`Unknown diagnostic code: ${record.code}`);
	}
	const output: Record<string, unknown> = {
		code: record.code,
		severity: definition.severity,
		recoverable: definition.recoverable,
		stage: definition.stage
	};
	if (record.location !== undefined) {
		output['location'] = {
			kind: record.location.kind,
			value: record.location.value
		};
	}
	const details: Record<string, string | number | boolean> = {};
	for (const field of definition.details) {
		const value = record.details[field.name];
		if (value !== undefined) {
			details[field.name] = value;
		}
	}
	output['details'] = details;
	return JSON.stringify(output);
}

// ---------------------------------------------------------------------------
// Freezing
// ---------------------------------------------------------------------------

/**
 * Recursively freeze a plain-data value (arrays and plain objects only).
 * Used to make the catalog deeply immutable.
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
