/**
 * RFC-4102 Story A — source adapter probe, match, and load-result contracts.
 *
 * These contracts let a source adapter declare — *before* any content is
 * loaded — whether it can handle a given source, how specifically it matches,
 * which host capabilities it requires, and why. The orchestrator (Story B)
 * uses `SourceMatch` to pick adapters deterministically; the load phase
 * (Story C) consumes the five-way `SourceLoadOutcome` union to decide
 * fallback to the DOM adapter.
 *
 * Module constraints (same family as `sources/contracts.ts`):
 * - Pure data + total runtime validation. Never throws on user-shaped
 *   input; all failures are structured results.
 * - DOM-free: no host globals, no concrete linkedom/JSDOM/browser classes.
 *   The probe carries only *pre-collected* plain-data DOM fingerprints
 *   (strings), never a live document.
 * - No transport: this module declares no fetch/XHR/port types and the
 *   `SourceProbe` type is pure data. Cheap probing must be a pure function
 *   of the probe (see `SourceAdapter.canHandle` — deliberately synchronous
 *   so a probe cannot hide a network round-trip behind a Promise).
 * - Closed schemas: undeclared input fields are rejected; enum values are
 *   closed sets checked exhaustively.
 * - All emitted plain-data values are deep-frozen.
 */

import { isValidAbsoluteUrl } from '../../core/input/contracts';
import type { SourceDocument, SourceMissingReason } from '../contracts';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Closed set of host-declared capabilities an adapter may require.
 * - `'network'`: the adapter performs network transport (API requests) at
 *   load time. Never needed at probe time.
 * - `'credentials'`: the adapter needs an authenticated session for the
 *   target origin.
 */
export type SourceCapability = 'network' | 'credentials';

/**
 * Closed set of pre-collected DOM fingerprint kinds. All plain data —
 * collected by the host before probing, never a live DOM node.
 * - `'selector-hit'`: a CSS selector matched at least one element.
 * - `'meta'`: a `<meta name>`/property with a non-empty value.
 * - `'element-present'`: a tag name (or id/class token) occurs in the page.
 */
export type SourceDomHintKind = 'selector-hit' | 'meta' | 'element-present';

/** One pre-collected plain-data DOM fingerprint entry. */
export interface SourceDomHint {
	readonly kind: SourceDomHintKind;
	/** Selector / meta name / token the hint refers to. */
	readonly value: string;
}

/**
 * The cheap-probe input. Everything an adapter may read to decide
 * applicability — URL, pre-collected DOM fingerprints, and host-declared
 * capabilities. Pure data; carrying a document or transport here is a
 * contract violation the constructor rejects.
 */
export interface SourceProbe {
	/** Absolute URL of the source being handled. */
	readonly url: string;
	/** Host-declared capabilities available in this environment. */
	readonly capabilities: readonly SourceCapability[];
	/** Pre-collected plain-data DOM fingerprints. */
	readonly domHints: readonly SourceDomHint[];
}

/**
 * Closed set of load outcome statuses (RFC-4102).
 * - `'success'`: content loaded and passed completeness checks.
 * - `'not-applicable'`: re-checked at load time, the adapter no longer
 *   applies (page shape changed between probe and load).
 * - `'unauthorized'`: required credentials/permission were not granted.
 * - `'incomplete'`: data arrived but failed completeness checks; may carry
 *   a partial document plus checkable missing reasons.
 * - `'failed'`: transport or unexpected error; nothing usable was produced.
 */
export type SourceLoadStatus =
	| 'success'
	| 'not-applicable'
	| 'unauthorized'
	| 'incomplete'
	| 'failed';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Closed set of stable, machine-readable validation error codes.
 * - `'not-an-object'` / `'undeclared-field'` / `'missing-required-field'` /
 *   `'wrong-type'`: structural input problems.
 * - `'invalid-url'`: `url` is not an absolute URL.
 * - `'unknown-capability'` / `'unknown-dom-hint-kind'`: enum values outside
 *   the closed sets.
 * - `'duplicate-capability'` / `'duplicate-dom-hint'`: repeated entries.
 * - `'invalid-adapter-id'`: empty or over-length adapter id.
 * - `'negative-specificity'`: specificity below zero.
 * - `'requirement-not-declared'`: the match requires a capability that is
 *   not part of the closed capability set.
 * - `'unknown-load-status'`: outcome status outside the closed set.
 * - `'success-requires-document'`: `'success'` without a document.
 * - `'outcome-forbidden-document'`: a non-success outcome carries a
 *   document where none is allowed.
 * - `'incomplete-requires-reason'`: `'incomplete'` without missing reasons.
 * - `'missing-reason-forbidden'`: a status that is not `'incomplete'`
 *   carries missing reasons.
 * - `'failed-requires-error'`: `'failed'` without a structured error.
 * - `'impostor-content'`: Markdown/Profile-shaped payloads where a source
 *   document belongs.
 */
export type SourceSelectionErrorCode =
	| 'not-an-object'
	| 'undeclared-field'
	| 'missing-required-field'
	| 'wrong-type'
	| 'invalid-url'
	| 'unknown-capability'
	| 'unknown-dom-hint-kind'
	| 'duplicate-capability'
	| 'duplicate-dom-hint'
	| 'invalid-adapter-id'
	| 'negative-specificity'
	| 'requirement-not-declared'
	| 'unknown-load-status'
	| 'success-requires-document'
	| 'outcome-forbidden-document'
	| 'incomplete-requires-reason'
	| 'missing-reason-forbidden'
	| 'failed-requires-error'
	| 'impostor-content';

/** Structured, stable validation error. Never throws on bad input. */
export interface SourceSelectionError {
	readonly code: SourceSelectionErrorCode;
	readonly field?: string;
	readonly message: string;
}

/** Discriminated result; check `ok` before reading `value`/`error`. */
export type SourceSelectionResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: SourceSelectionError };

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** Maximum capabilities declared per probe. */
export const MAX_PROBE_CAPABILITIES = 8;

/** Maximum DOM hints per probe. */
export const MAX_PROBE_DOM_HINTS = 64;

/** Maximum characters per hint value / explanation / adapter id. */
export const MAX_DOM_HINT_VALUE_LENGTH = 256;
export const MAX_MATCH_EXPLANATION_LENGTH = 512;
export const MAX_SOURCE_ADAPTER_ID_LENGTH = 128;

// ---------------------------------------------------------------------------
// SourceProbe
// ---------------------------------------------------------------------------

const CAPABILITIES = new Set<string>(['network', 'credentials']);
const DOM_HINT_KINDS = new Set<string>(['selector-hit', 'meta', 'element-present']);

const PROBE_FIELDS = new Set<string>(['url', 'capabilities', 'domHints']);

/** Payload keys that can never ride along on probe-shaped objects. */
const IMPOSTOR_PAYLOAD_KEYS = new Set<string>([
	'document',
	'markdown',
	'profile',
	'fetch',
	'xmlHttpRequest',
]);

/** Construct one validated, frozen `SourceProbe` from `unknown` input. */
export function createSourceProbe(input: unknown): SourceSelectionResult<SourceProbe> {
	try {
		return createSourceProbeUnchecked(input);
	} catch {
		return failure('wrong-type', 'source probe construction failed unexpectedly');
	}
}

function createSourceProbeUnchecked(input: unknown): SourceSelectionResult<SourceProbe> {
	if (!isRecord(input)) {
		return failure('not-an-object', 'source probe input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (IMPOSTOR_PAYLOAD_KEYS.has(key)) {
			return failure(
				'impostor-content',
				`source probes are pure data and cannot carry '${key}'`,
				key,
			);
		}
		if (!PROBE_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	const url = input['url'];
	if (url === undefined) {
		return failure('missing-required-field', 'url is required', 'url');
	}
	if (typeof url !== 'string' || !isValidAbsoluteUrl(url)) {
		return failure('invalid-url', 'url must be an absolute URL string', 'url');
	}

	const capabilities = readStringSet(
		input['capabilities'],
		'capabilities',
		CAPABILITIES,
		'unknown-capability',
		'capabilities must be network|credentials',
		'duplicate-capability',
	);
	if (!capabilities.ok) return capabilities;
	if (capabilities.value.length > MAX_PROBE_CAPABILITIES) {
		return failure(
			'wrong-type',
			`capabilities exceeds ${MAX_PROBE_CAPABILITIES} entries`,
			'capabilities',
		);
	}

	const rawHints = input['domHints'] ?? [];
	if (!Array.isArray(rawHints)) {
		return failure('wrong-type', 'domHints must be an array', 'domHints');
	}
	if (rawHints.length > MAX_PROBE_DOM_HINTS) {
		return failure('wrong-type', `domHints exceeds ${MAX_PROBE_DOM_HINTS} entries`, 'domHints');
	}
	const hints: SourceDomHint[] = [];
	const seenHints = new Set<string>();
	for (const raw of rawHints) {
		if (!isRecord(raw)) {
			return failure('wrong-type', 'domHints entries must be objects', 'domHints');
		}
		const kind = raw['kind'];
		if (typeof kind !== 'string' || !DOM_HINT_KINDS.has(kind)) {
			return failure(
				'unknown-dom-hint-kind',
				'domHint kind must be selector-hit|meta|element-present',
				'domHints',
			);
		}
		const value = raw['value'];
		if (typeof value !== 'string' || value === '') {
			return failure('wrong-type', 'domHint value must be a non-empty string', 'domHints');
		}
		const bounded = sanitize(value, MAX_DOM_HINT_VALUE_LENGTH);
		const key = `${kind}:${bounded}`;
		if (seenHints.has(key)) {
			return failure('duplicate-dom-hint', `duplicate dom hint '${key}'`, 'domHints');
		}
		seenHints.add(key);
		hints.push(Object.freeze({ kind: kind as SourceDomHintKind, value: bounded }));
	}

	return {
		ok: true,
		value: Object.freeze({
			url,
			capabilities: Object.freeze(capabilities.value.slice()) as readonly SourceCapability[],
			domHints: Object.freeze(hints),
		}),
	};
}

// ---------------------------------------------------------------------------
// SourceMatch
// ---------------------------------------------------------------------------

const MATCH_FIELDS = new Set<string>([
	'applicable',
	'specificity',
	'requirements',
	'explanation',
]);

/**
 * A cheap probe's verdict. `specificity` orders adapters deterministically:
 * 0 means "matches nothing in particular" (the DOM fallback's value); higher
 * values are more specific. `requirements` lists the closed-set capabilities
 * the adapter needs at *load* time (never at probe time). `explanation` is a
 * bounded human-readable reason consumed by diagnostics.
 */
export interface SourceMatch {
	readonly applicable: boolean;
	readonly specificity: number;
	readonly requirements: readonly SourceCapability[];
	readonly explanation: string;
}

/** Construct one validated, frozen `SourceMatch` from `unknown` input. */
export function createSourceMatch(input: unknown): SourceSelectionResult<SourceMatch> {
	try {
		return createSourceMatchUnchecked(input);
	} catch {
		return failure('wrong-type', 'source match construction failed unexpectedly');
	}
}

function createSourceMatchUnchecked(input: unknown): SourceSelectionResult<SourceMatch> {
	if (!isRecord(input)) {
		return failure('not-an-object', 'source match input must be an object');
	}
	for (const key of Object.keys(input)) {
		if (!MATCH_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	const applicable = input['applicable'];
	if (typeof applicable !== 'boolean') {
		return failure('wrong-type', 'applicable must be a boolean', 'applicable');
	}

	const specificity = input['specificity'];
	if (typeof specificity !== 'number' || !Number.isFinite(specificity) || specificity < 0) {
		return failure('negative-specificity', 'specificity must be a finite number >= 0', 'specificity');
	}

	const requirements = readStringSet(
		input['requirements'] ?? [],
		'requirements',
		CAPABILITIES,
		'requirement-not-declared',
		'requirements must be network|credentials',
		'duplicate-capability',
	);
	if (!requirements.ok) return requirements;

	const explanationRaw = input['explanation'];
	if (typeof explanationRaw !== 'string') {
		return failure('wrong-type', 'explanation must be a string', 'explanation');
	}

	return {
		ok: true,
		value: Object.freeze({
			applicable,
			specificity,
			requirements: Object.freeze(requirements.value.slice()) as readonly SourceCapability[],
			explanation: sanitize(explanationRaw, MAX_MATCH_EXPLANATION_LENGTH),
		}),
	};
}

// ---------------------------------------------------------------------------
// SourceLoadOutcome
// ---------------------------------------------------------------------------

/**
 * The five-way load result union (RFC-4102). Only `'success'` carries a
 * guaranteed document; `'incomplete'` may carry a partial one plus checkable
 * missing reasons; every other variant explains itself.
 */
export type SourceLoadOutcome =
	| { readonly status: 'success'; readonly document: SourceDocument }
	| { readonly status: 'not-applicable'; readonly reason: string }
	| { readonly status: 'unauthorized'; readonly reason: string }
	| {
			readonly status: 'incomplete';
			readonly reason: string;
			readonly missingReasons: readonly SourceMissingReason[];
			readonly document?: SourceDocument;
	  }
	| {
			readonly status: 'failed';
			readonly error: { readonly code: string; readonly message: string };
	  };

const MISSING_REASONS = new Set<string>([
	'unauthorized',
	'network-error',
	'incomplete-data',
	'unavailable',
]);

const SOURCE_KINDS = new Set<string>(['dom', 'extractor', 'api']);

const SOURCE_COMPLETENESS = new Set<string>(['complete', 'partial', 'unknown']);

const SOURCE_URL_SOURCES = new Set<string>(['explicit', 'document', 'fallback', 'none']);

/**
 * Construct one validated, frozen `SourceLoadOutcome` from `unknown` input.
 * Enforces per-status invariants:
 * - `'success'` requires a `SourceDocument`-shaped document.
 * - `'incomplete'` requires at least one closed-set missing reason and may
 *   carry a partial document.
 * - `'failed'` requires a structured `{ code, message }` error.
 * - No status other than `'success'`/`'incomplete'` may carry a document.
 */
export function createSourceLoadOutcome(input: unknown): SourceSelectionResult<SourceLoadOutcome> {
	try {
		return createSourceLoadOutcomeUnchecked(input);
	} catch {
		return failure('wrong-type', 'source load outcome construction failed unexpectedly');
	}
}

function createSourceLoadOutcomeUnchecked(input: unknown): SourceSelectionResult<SourceLoadOutcome> {
	if (!isRecord(input)) {
		return failure('not-an-object', 'source load outcome input must be an object');
	}
	const status = input['status'];
	if (typeof status !== 'string') {
		return failure('missing-required-field', 'status is required', 'status');
	}
	const allowedFields = outcomeFieldsForStatus(status);
	if (allowedFields !== undefined) {
		for (const key of Object.keys(input)) {
			if (!allowedFields.has(key)) {
				if (key === 'document' && status !== 'success' && status !== 'incomplete') {
					return failure(
						'outcome-forbidden-document',
						`status '${status}' must not carry a document`,
						'document',
					);
				}
				return failure('undeclared-field', `undeclared field '${key}'`, key);
			}
		}
	}

	switch (status) {
		case 'success': {
			const document = input['document'];
			if (document === undefined) {
				return failure('success-requires-document', "status 'success' requires a document", 'document');
			}
			if (!isSourceDocumentShaped(document)) {
				return failure('impostor-content', 'document must be a SourceDocument', 'document');
			}
			return {
				ok: true,
				value: Object.freeze({ status: 'success', document: document as SourceDocument }),
			};
		}
		case 'not-applicable':
		case 'unauthorized': {
			const reason = requireReason(input, status);
			if (!reason.ok) return reason;
			return { ok: true, value: Object.freeze({ status, reason: reason.value }) };
		}
		case 'incomplete': {
			const reason = requireReason(input, status);
			if (!reason.ok) return reason;
			const rawReasons = input['missingReasons'];
			if (!Array.isArray(rawReasons) || rawReasons.length === 0) {
				return failure(
					'incomplete-requires-reason',
					"status 'incomplete' requires at least one missing reason",
					'missingReasons',
				);
			}
			for (const value of rawReasons) {
				if (typeof value !== 'string' || !MISSING_REASONS.has(value)) {
					return failure(
						'wrong-type',
						'missingReasons values must be unauthorized|network-error|incomplete-data|unavailable',
						'missingReasons',
					);
				}
			}
			const document = input['document'];
			if (document !== undefined && !isSourceDocumentShaped(document)) {
				return failure('impostor-content', 'document must be a SourceDocument', 'document');
			}
			const outcome: SourceLoadOutcome = document !== undefined
				? {
						status: 'incomplete',
						reason: reason.value,
						missingReasons: Object.freeze(rawReasons.slice()) as readonly SourceMissingReason[],
						document: document as SourceDocument,
					}
				: {
						status: 'incomplete',
						reason: reason.value,
						missingReasons: Object.freeze(rawReasons.slice()) as readonly SourceMissingReason[],
					};
			return { ok: true, value: Object.freeze(outcome) };
		}
		case 'failed': {
			const rawError = input['error'];
			if (!isRecord(rawError)) {
				return failure('failed-requires-error', "status 'failed' requires a structured error", 'error');
			}
			const code = rawError['code'];
			const message = rawError['message'];
			if (typeof code !== 'string' || code === '' || typeof message !== 'string') {
				return failure('failed-requires-error', 'error must be { code, message } strings', 'error');
			}
			return {
				ok: true,
				value: Object.freeze({
					status: 'failed',
					error: Object.freeze({ code, message: sanitize(message, 512) }),
				}),
			};
		}
		default:
			return failure(
				'unknown-load-status',
				'status must be one of success|not-applicable|unauthorized|incomplete|failed',
				'status',
			);
	}
}

// ---------------------------------------------------------------------------
// SourceAdapter
// ---------------------------------------------------------------------------

/**
 * The source adapter contract (P4.1). `canHandle` is a *synchronous pure
 * function of the probe* — cheap by construction: it may read the URL,
 * pre-collected DOM fingerprints, and declared capabilities, and must not
 * perform network/transport work or touch a live DOM. `load` performs the
 * expensive work (Story C wires cancellation and fallback); it receives the
 * adapter-specific input through its own injected ports and resolves to a
 * validated `SourceLoadOutcome`.
 */
export interface SourceAdapter {
	/** Stable, unique adapter identifier (e.g. `defuddle.dom`). */
	readonly id: string;
	/** Cheap synchronous applicability probe. No network, no live DOM. */
	canHandle(probe: SourceProbe): SourceSelectionResult<SourceMatch>;
	/** Load content. Resolves; never rejects — failures are outcomes. */
	load(input: unknown): Promise<SourceLoadOutcome>;
}

/** Validate an adapter id against the shared bounds. */
export function isValidSourceAdapterId(id: string): boolean {
	const sanitized = sanitize(id, MAX_SOURCE_ADAPTER_ID_LENGTH);
	return id === sanitized && id.length > 0 && /^[\w.-]+$/.test(id);
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/**
 * Serialize a match deterministically for golden tests and selector
 * explanations. Field order is fixed.
 */
export function serializeSourceMatch(match: SourceMatch): string {
	return JSON.stringify({
		applicable: match.applicable,
		specificity: match.specificity,
		requirements: match.requirements,
		explanation: match.explanation,
	});
}

/**
 * Serialize a load outcome deterministically; documents are summarized by
 * their source kind and effective URL only.
 */
export function serializeSourceLoadOutcome(outcome: SourceLoadOutcome): string {
	switch (outcome.status) {
		case 'success':
			return JSON.stringify({
				status: outcome.status,
				sourceKind: outcome.document.source.kind,
				effectiveUrl: outcome.document.source.effectiveUrl,
			});
		case 'incomplete':
			return JSON.stringify({
				status: outcome.status,
				reason: outcome.reason,
				missingReasons: outcome.missingReasons,
				hasDocument: outcome.document !== undefined,
			});
		case 'failed':
			return JSON.stringify({ status: outcome.status, code: outcome.error.code });
		default:
			return JSON.stringify({ status: outcome.status, reason: outcome.reason });
	}
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Minimal structural check for a `SourceDocument` (plain-data shape). */
function isSourceDocumentShaped(value: unknown): boolean {
	if (!isRecord(value)) return false;
	const document = value['document'];
	const source = value['source'];
	return (
		isRecord(document) &&
		typeof document['URL'] === 'string' &&
		typeof value['completeness'] === 'string' &&
		SOURCE_COMPLETENESS.has(value['completeness']) &&
		Array.isArray(value['missingReasons']) &&
		Array.isArray(value['provenance']) &&
		isRecord(source) &&
		typeof source['kind'] === 'string' &&
		SOURCE_KINDS.has(source['kind']) &&
		typeof source['effectiveUrl'] === 'string' &&
		typeof source['urlSource'] === 'string' &&
		SOURCE_URL_SOURCES.has(source['urlSource'])
	);
}

function outcomeFieldsForStatus(status: string): Set<string> | undefined {
	switch (status) {
		case 'success':
			return new Set(['status', 'document']);
		case 'not-applicable':
		case 'unauthorized':
			return new Set(['status', 'reason']);
		case 'incomplete':
			return new Set(['status', 'reason', 'missingReasons', 'document']);
		case 'failed':
			return new Set(['status', 'error']);
		default:
			return undefined;
	}
}

function sanitize(value: string, max: number): string {
	return value.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, max);
}

function requireReason(
	input: Record<string, unknown>,
	status: string,
): SourceSelectionResult<string> {
	const reason = input['reason'];
	if (typeof reason !== 'string' || reason === '') {
		return failure('wrong-type', `status '${status}' requires a non-empty reason`, 'reason');
	}
	return { ok: true, value: sanitize(reason, MAX_MATCH_EXPLANATION_LENGTH) };
}

function readStringSet(
	raw: unknown,
	field: string,
	allowed: Set<string>,
	unknownCode: SourceSelectionErrorCode,
	unknownMessage: string,
	duplicateCode: SourceSelectionErrorCode,
): SourceSelectionResult<string[]> {
	if (raw === undefined) raw = [];
	if (!Array.isArray(raw)) {
		return failure('wrong-type', `${field} must be an array`, field);
	}
	const values: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== 'string' || !allowed.has(entry)) {
			return failure(unknownCode, unknownMessage, field);
		}
		if (values.includes(entry)) {
			return failure(duplicateCode, `duplicate entry '${entry}' in ${field}`, field);
		}
		values.push(entry);
	}
	return { ok: true, value: values };
}

function failure(
	code: SourceSelectionErrorCode,
	message: string,
	field?: string,
): { ok: false; error: SourceSelectionError } {
	return { ok: false, error: createSourceSelectionError(code, message, field) };
}

/** Construct a frozen, structured `SourceSelectionError`. */
export function createSourceSelectionError(
	code: SourceSelectionErrorCode,
	message: string,
	field?: string,
): SourceSelectionError {
	return Object.freeze({ code, message, ...(field !== undefined ? { field } : {}) });
}
