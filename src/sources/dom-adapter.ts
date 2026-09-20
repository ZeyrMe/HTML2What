/**
 * RFC-4101 Story B — default DOM source adapter.
 *
 * Wraps the entry working document (the engine-owned clone produced by the
 * RFC-2102 ownership step) into a validated `SourceDocument`:
 * - inherits the effective URL and its closed-set provenance from the
 *   `ProcessingContext` resolved at the entry (RFC-2101), never re-derives
 *   them from host globals;
 * - inherits any already-recorded canonical provenance entries and appends
 *   exactly one adoption entry marking the DOM handover into the source
 *   boundary;
 * - performs no network access, reads no browser globals, and imports no
 *   concrete DOM implementation (linkedom/JSDOM/browser). The working
 *   document is accepted purely through the structural port contract.
 *
 * Ownership (RFC-4101): this adapter does not clone. The caller must hand
 * over a private working document (the RFC-2102 clone); `createSourceDocument`
 * takes exclusive ownership and rejects documents already owned elsewhere.
 *
 * Completeness: `'unknown'`. A caller-supplied DOM document is the full page
 * as the host sees it, but the engine has no way to verify that the host page
 * itself was complete, so the honest value is `'unknown'` with no missing
 * reasons. Determining `'complete'`/`'partial'` belongs to future adapters
 * that can actually observe the source.
 *
 * Module constraints (same as `sources/contracts.ts`):
 * - DOM-free: only the structural `SourceDomDocument` port is touched.
 * - Total: never throws on user-shaped input; all failures are structured
 *   `SourceDocumentError` results reusing the closed Story A error codes.
 * - Closed input schema: undeclared fields are rejected.
 */

import { isValidAbsoluteUrl, type UrlSource } from '../core/input/contracts';
import {
	createCanonicalProvenanceEntry,
	type ProvenanceEntry,
} from '../diagnostics/provenance';
import {
	createSourceDocument,
	createSourceDocumentError,
	type SourceDocumentErrorCode,
	type SourceDocumentResult,
} from './contracts';

/** Stable identifier of the default DOM source adapter. */
export const DOM_SOURCE_ADAPTER_ID = 'defuddle.dom';

/** Declared input fields; anything else is rejected. */
const DECLARED_INPUT_FIELDS = new Set<string>([
	'document',
	'effectiveUrl',
	'urlSource',
	'inheritedProvenance',
]);

const URL_SOURCES = new Set<string>(['explicit', 'document', 'fallback', 'none']);

/**
 * Input for the default DOM source adapter. `document` is the entry working
 * document handed over to the source boundary; `effectiveUrl`/`urlSource`
 * come verbatim from the entry `ProcessingContext` (see `create-context.ts`).
 */
export interface DomSourceAdapterInput {
	readonly document: unknown;
	/** Effective URL from the processing context; `undefined` when none. */
	readonly effectiveUrl: string | undefined;
	/** Closed-set provenance of `effectiveUrl` from the processing context. */
	readonly urlSource: UrlSource;
	/** Already-recorded canonical provenance entries to carry over. */
	readonly inheritedProvenance?: readonly ProvenanceEntry[];
}

/** Result type: success carries the owned `SourceDocument`, failure a stable error. */
export type DomSourceResult = SourceDocumentResult;

/**
 * Wrap the entry working document into a `SourceDocument` (kind `'dom'`).
 *
 * Deterministic validation order:
 * 1. Input must be an object with only declared fields.
 * 2. `urlSource` must be a member of the closed `UrlSource` set.
 * 3. `effectiveUrl` must be a non-empty absolute URL unless `urlSource` is
 *    `'none'` (in which case it must be `undefined` or empty, and the source
 *    document records the empty string).
 * 4. The document must pass the structural `SourceDomDocument` port check
 *    and must not already be owned by another `SourceDocument`.
 *
 * On success the returned `SourceDocument` exclusively owns the working
 * document; the caller must not retain or mutate it further.
 */
export function createDomSourceDocument(input: unknown): DomSourceResult {
	try {
		return createDomSourceDocumentUnchecked(input);
	} catch {
		return failure('wrong-type', 'dom source document construction failed unexpectedly');
	}
}

function createDomSourceDocumentUnchecked(input: unknown): DomSourceResult {
	if (!isRecord(input)) {
		return failure('not-an-object', 'dom source adapter input must be an object');
	}
	const record: Record<string, unknown> = input;

	for (const key of Object.keys(record)) {
		if (!DECLARED_INPUT_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	// URL source: closed set, checked before the URL it qualifies.
	const rawUrlSource = record['urlSource'];
	if (
		typeof rawUrlSource !== 'string' ||
		!URL_SOURCES.has(rawUrlSource)
	) {
		return failure(
			'unknown-url-source',
			'urlSource must be one of explicit|document|fallback|none',
			'urlSource',
		);
	}

	// Effective URL: inherited from the processing context verbatim.
	const rawEffectiveUrl = record['effectiveUrl'];
	if (rawEffectiveUrl !== undefined && typeof rawEffectiveUrl !== 'string') {
		return failure('wrong-type', 'effectiveUrl must be a string or undefined', 'effectiveUrl');
	}
	const effectiveUrl = rawEffectiveUrl ?? '';

	if (rawUrlSource === 'none') {
		if (effectiveUrl !== '') {
			return failure(
				'invalid-url',
				"effectiveUrl must be empty when urlSource is 'none'",
				'effectiveUrl',
			);
		}
	} else if (effectiveUrl === '') {
		return failure(
			'invalid-url',
			`effectiveUrl is required when urlSource is '${rawUrlSource}'`,
			'effectiveUrl',
		);
	} else if (!isValidAbsoluteUrl(effectiveUrl)) {
		return failure(
			'invalid-url',
			'effectiveUrl must be an absolute URL when non-empty',
			'effectiveUrl',
		);
	}

	// Inherited provenance: array-shaped input; each entry is re-validated
	// against the canonical RFC-3302 shape by createSourceDocument below.
	const rawInherited = record['inheritedProvenance'];
	if (
		rawInherited !== undefined &&
		(!Array.isArray(rawInherited) ||
			rawInherited.some((entry) => typeof entry !== 'object' || entry === null))
	) {
		return failure(
			'wrong-type',
			'inheritedProvenance must be an array of provenance entries',
			'inheritedProvenance',
		);
	}
	const inheritedProvenance: readonly unknown[] = rawInherited ?? [];

	// One adoption entry: records the DOM handover into the source boundary.
	// The stable id is derived deterministically, so the same handover always
	// produces the same provenance id across runs and processes.
	const adoption = createCanonicalProvenanceEntry({
		source: 'dom',
		stage: 'parse',
		status: 'exact',
		handlerId: DOM_SOURCE_ADAPTER_ID,
		location: {
			kind: 'source-ref',
			value: `url-source:${rawUrlSource}`,
		},
		evidence: [
			{
				kind: 'metadata',
				summary:
					effectiveUrl === ''
						? 'entry working document adopted; no effective url resolved'
						: `entry working document adopted; effective url ${effectiveUrl}`,
				truncated: false,
			},
		],
	});
	if (!adoption.ok) {
		return failure(
			'invalid-provenance',
			`adoption provenance entry could not be built: ${adoption.error.reason}`,
			'provenance',
		);
	}

	return createSourceDocument({
		document: record['document'],
		kind: 'dom',
		effectiveUrl,
		urlSource: rawUrlSource,
		adapterId: DOM_SOURCE_ADAPTER_ID,
		completeness: 'unknown',
		missingReasons: [],
		provenance: [...inheritedProvenance, adoption.value],
	});
}

/** Total record check; never throws. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Single construction path for adapter-level failures. */
function failure(
	code: SourceDocumentErrorCode,
	message: string,
	field?: string,
): DomSourceResult {
	return { ok: false, error: createSourceDocumentError(code, message, field) };
}
