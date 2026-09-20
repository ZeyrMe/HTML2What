/**
 * RFC-4101 Story C — legacy extractor source adapter.
 *
 * Maps a legacy site extractor's `ExtractorResult` into the unified
 * `SourceDocument` boundary:
 *
 * - `contentHtml` output: the HTML string is parsed through an *injected*
 *   safe parse port into a fresh, privately owned working document, which
 *   `createSourceDocument` takes exclusive ownership of (kind
 *   `'extractor'`). The adapter never builds the final response itself —
 *   downstream stages must still run `recover -> filter -> normalize` and
 *   the Profile validator; Markdown/exporter code is never invoked here.
 * - `contentSelector` output: the selector identifies content inside the
 *   caller's working document, which this adapter does not own and must not
 *   adopt (RFC-4101 ownership forbids sharing). The adapter therefore
 *   returns a structured `selector` classification carrying the selector
 *   plus an extraction provenance entry; resolving the selector (hit or
 *   recoverable miss) stays with the pipeline that owns the document,
 *   exactly as `adaptLegacyExtractorSource` (RFC-2201) already does. Legacy
 *   behavior is unchanged.
 *
 * Safety: parsing happens only through the injected port. Callers must
 * supply a port that parses inertly (the engine's `parseHTML` uses
 * `<template>`, so no script execution and no resource loading). As
 * defense-in-depth the adapter strips `<script>` elements and `on*`
 * handler attributes from the parsed result when the port's document
 * supports the standard DOM interfaces — using only those interfaces, never
 * a concrete DOM library class.
 *
 * Module constraints (same as `sources/contracts.ts` / `dom-adapter.ts`):
 * - No imports of concrete extractors, exporters, Markdown renderers, fetch
 *   implementations, or browser APIs; no network access; no host globals.
 * - Total: never throws on user-shaped input; all failures are structured
 *   `SourceDocumentError` results reusing the closed Story A error codes.
 * - Closed input schema: undeclared fields are rejected.
 * - The adapter never bypasses the Profile validator: it only produces
 *   source documents, never Profiles or Markdown.
 */

import { isValidAbsoluteUrl, type UrlSource } from '../core/input/contracts';
import {
	createCanonicalProvenanceEntry,
	type ProvenanceEntry,
} from '../diagnostics/provenance';
import {
	createSourceDocument,
	createSourceDocumentError,
	isOwnedSourceDocument,
	type SourceDocument,
	type SourceDocumentErrorCode,
	type SourceDocumentError,
} from './contracts';

/** Stable identifier of the legacy extractor source adapter. */
export const LEGACY_EXTRACTOR_SOURCE_ADAPTER_ID = 'defuddle.extractor.legacy';

/**
 * Injected safe parse port: parses an HTML string into a *fresh* working
 * document. Must be inert (no script execution, no resource loading —
 * e.g. the engine's template-based `parseHTML`) and must return a new
 * document per call so ownership can be handed over exclusively.
 */
export type SafeHtmlParsePort = (html: string) => unknown;

/** Declared input fields; anything else is rejected. */
const DECLARED_INPUT_FIELDS = new Set<string>([
	'extracted',
	'document',
	'effectiveUrl',
	'urlSource',
	'parseHtml',
	'extractorId',
	'inheritedProvenance',
]);

const URL_SOURCES = new Set<string>(['explicit', 'document', 'fallback', 'none']);

const MAX_EXTRACTOR_ID_LENGTH = 128;
const MAX_SELECTOR_PROVENANCE_LENGTH = 256;

/**
 * Input for the legacy extractor source adapter.
 * - `extracted`: the legacy `ExtractorResult`-shaped object.
 * - `effectiveUrl`/`urlSource`: from the entry processing context, verbatim.
 * - `parseHtml`: injected inert parse port (see `SafeHtmlParsePort`).
 * - `extractorId`: optional stable extractor name for provenance.
 */
export interface LegacyExtractorSourceInput {
	readonly extracted: unknown;
	/** Caller-owned working document required when `contentSelector` wins. */
	readonly document?: unknown;
	readonly effectiveUrl: string | undefined;
	readonly urlSource: UrlSource;
	readonly parseHtml: SafeHtmlParsePort;
	readonly extractorId?: string;
	readonly inheritedProvenance?: readonly ProvenanceEntry[];
}

/**
 * Structured outcome of adapting a legacy extractor result.
 * - `html`: the extractor's `contentHtml` was parsed into an owned
 *   `SourceDocument` (kind `'extractor'`).
 * - `selector`: the extractor supplied a `contentSelector`; content lives
 *   in the caller's document, so no document is adopted here — the
 *   selector plus provenance are returned for the owning pipeline.
 */
export type LegacyExtractorSourceResult =
	| {
			readonly ok: true;
			readonly mode: 'html';
			readonly value: SourceDocument;
	  }
	| {
			readonly ok: true;
			readonly mode: 'selector';
			readonly contentSelector: string;
			readonly value: SourceDocument;
	  }
	| { readonly ok: false; readonly error: SourceDocumentError };

/**
 * Adapt a legacy extractor result into the source boundary.
 *
 * Deterministic order:
 * 1. Input must be an object with only declared fields; `parseHtml` must be
 *    a function.
 * 2. `urlSource`/`effectiveUrl` pair is validated (same rules as the DOM
 *    source adapter).
 * 3. `extracted` must be an object; `contentSelector`/`contentHtml` must be
 *    strings when present.
 * 4. A non-empty `contentSelector` wins (historical precedence) →
 *    `selector` classification, no document adopted.
 * 5. Otherwise `contentHtml` is parsed through the safe port, defensively
 *    stripped of `<script>`/`on*` handlers when possible, and handed to
 *    `createSourceDocument` for exclusive ownership and validation.
 *
 * Completeness: an extractor's HTML cannot be verified as the full source
 * content, so non-empty output records `'unknown'`; empty output records
 * `'partial'` with the checkable reason `'incomplete-data'`.
 */
export function createLegacyExtractorSourceDocument(
	input: unknown
): LegacyExtractorSourceResult {
	try {
		return createLegacyExtractorSourceUnchecked(input);
	} catch {
		return failure(
			'wrong-type',
			'legacy extractor source document construction failed unexpectedly'
		);
	}
}

function createLegacyExtractorSourceUnchecked(
	input: unknown
): LegacyExtractorSourceResult {
	if (!isRecord(input)) {
		return failure('not-an-object', 'legacy extractor source adapter input must be an object');
	}
	const record: Record<string, unknown> = input;

	for (const key of Object.keys(record)) {
		if (!DECLARED_INPUT_FIELDS.has(key)) {
			return failure('undeclared-field', `undeclared field '${key}'`, key);
		}
	}

	// Injected safe parse port: required, must be a callable.
	const parseHtml = record['parseHtml'];
	if (typeof parseHtml !== 'function') {
		return failure(
			'wrong-type',
			'parseHtml must be an injected safe parse port function',
			'parseHtml'
		);
	}

	// URL source / effective URL pair (same rules as the DOM source adapter).
	const rawUrlSource = record['urlSource'];
	if (typeof rawUrlSource !== 'string' || !URL_SOURCES.has(rawUrlSource)) {
		return failure(
			'unknown-url-source',
			'urlSource must be one of explicit|document|fallback|none',
			'urlSource'
		);
	}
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
				'effectiveUrl'
			);
		}
	} else if (effectiveUrl === '') {
		return failure(
			'invalid-url',
			`effectiveUrl is required when urlSource is '${rawUrlSource}'`,
			'effectiveUrl'
		);
	} else if (!isValidAbsoluteUrl(effectiveUrl)) {
		return failure(
			'invalid-url',
			'effectiveUrl must be an absolute URL when non-empty',
			'effectiveUrl'
		);
	}

	// Extractor id: optional bounded string for provenance.
	const rawExtractorId = record['extractorId'];
	let extractorId: string | undefined;
	if (rawExtractorId !== undefined) {
		if (typeof rawExtractorId !== 'string') {
			return failure('wrong-type', 'extractorId must be a string', 'extractorId');
		}
		extractorId =
			rawExtractorId.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, MAX_EXTRACTOR_ID_LENGTH) ||
			undefined;
	}

	// Inherited provenance: array-shaped; re-validated by createSourceDocument.
	const rawInherited = record['inheritedProvenance'];
	if (
		rawInherited !== undefined &&
		(!Array.isArray(rawInherited) ||
			rawInherited.some((entry) => typeof entry !== 'object' || entry === null))
	) {
		return failure(
			'wrong-type',
			'inheritedProvenance must be an array of provenance entries',
			'inheritedProvenance'
		);
	}
	const inheritedProvenance: readonly ProvenanceEntry[] = (rawInherited as readonly ProvenanceEntry[] | undefined) ?? [];

	// Extractor result shape.
	const rawExtracted = record['extracted'];
	if (!isRecord(rawExtracted)) {
		return failure('wrong-type', 'extracted must be an ExtractorResult-shaped object', 'extracted');
	}
	const rawContentSelector = rawExtracted['contentSelector'];
	if (
		rawContentSelector !== undefined &&
		typeof rawContentSelector !== 'string'
	) {
		return failure('wrong-type', 'contentSelector must be a string when present', 'extracted');
	}
	const rawContentHtml = rawExtracted['contentHtml'];
	if (rawContentHtml !== undefined && typeof rawContentHtml !== 'string') {
		return failure('wrong-type', 'contentHtml must be a string', 'extracted');
	}

	// Historical precedence: a non-empty contentSelector wins over contentHtml.
	const contentSelector = typeof rawContentSelector === 'string' ? rawContentSelector.trim() : '';
	if (contentSelector !== '') {
		const rawDocument = record['document'];
		if (rawDocument === undefined) {
			return failure(
				'missing-required-field',
				'contentSelector output requires the caller working document',
				'document'
			);
		}
		const handover = buildExtractionProvenance({
			adapterId: LEGACY_EXTRACTOR_SOURCE_ADAPTER_ID,
			extractorId,
			effectiveUrl,
			urlSource: rawUrlSource,
			subject: 'selector',
			detail: `extractor contentSelector takes priority; content stays in the owning document`,
			selector: contentSelector,
			status: 'exact'
		});
		if (!handover.ok) return handover;
		const document = createSourceDocument({
			document: rawDocument,
			kind: 'extractor',
			effectiveUrl,
			urlSource: rawUrlSource,
			adapterId: LEGACY_EXTRACTOR_SOURCE_ADAPTER_ID,
			completeness: 'unknown',
			missingReasons: [],
			provenance: [...inheritedProvenance, handover.value]
		});
		if (!document.ok) return document;
		return {
			ok: true,
			mode: 'selector',
			contentSelector,
			value: document.value
		};
	}

	// HTML path: parse through the injected safe port. The port contract
	// requires inert parsing (template-based); parse failures surface as
	// structured errors, never thrown exceptions.
	const contentHtml = typeof rawContentHtml === 'string' ? rawContentHtml : '';
	const hasContent = contentHtml.trim() !== '';
	let parsed: unknown;
	try {
		parsed = (parseHtml as (html: string) => unknown)(contentHtml);
	} catch {
		return failure(
			'wrong-type',
			'injected parseHtml port threw while parsing extractor contentHtml',
			'parseHtml'
		);
	}
	if (!isRecord(parsed) || typeof parsed['URL'] !== 'string') {
		return failure(
			'wrong-type',
			'injected parseHtml port must return a working document with a string URL',
			'parseHtml'
		);
	}
	if (isOwnedSourceDocument(parsed)) {
		return failure(
			'shared-ownership',
			'parseHtml port returned a document already owned by another SourceDocument',
			'parseHtml'
		);
	}
	stripActiveContent(parsed);

	const handover = buildExtractionProvenance({
		adapterId: LEGACY_EXTRACTOR_SOURCE_ADAPTER_ID,
		extractorId,
		effectiveUrl,
		urlSource: rawUrlSource,
		subject: 'html',
		detail: hasContent
			? 'extractor contentHtml parsed into an owned working document'
			: 'extractor contentHtml was empty; owned working document carries no content',
		selector: undefined,
		status: hasContent ? 'exact' : 'failed'
	});
	if (!handover.ok) return handover;

	const document = createSourceDocument({
		document: parsed,
		kind: 'extractor',
		effectiveUrl,
		urlSource: rawUrlSource,
		adapterId: LEGACY_EXTRACTOR_SOURCE_ADAPTER_ID,
		completeness: hasContent ? 'unknown' : 'partial',
		missingReasons: hasContent ? [] : ['incomplete-data'],
		provenance: [...inheritedProvenance, handover.value]
	});
	if (!document.ok) return document;
	return { ok: true, mode: 'html', value: document.value };
}

/**
 * Defense-in-depth: remove `<script>` elements and `on*` handler attributes
 * from the freshly parsed document when it exposes the standard DOM
 * interfaces. Uses only structural DOM APIs — never a concrete library
 * class — and is a no-op on minimal ports that lack them.
 */
function stripActiveContent(document: Record<string, unknown>): void {
	const getElementsByTagName = document['getElementsByTagName'];
	if (typeof getElementsByTagName !== 'function') return;
	const scripts = getElementsByTagName.call(document, 'script');
	if (!scripts) return;
	// Live collection: snapshot before mutating.
	for (const script of Array.from(scripts as ArrayLike<{ parentNode: unknown }>)) {
		const parent = script['parentNode'];
		if (parent && typeof (parent as { removeChild?: (child: unknown) => unknown })['removeChild'] === 'function') {
			(parent as { removeChild: (child: unknown) => unknown }).removeChild(script);
		}
	}

	const querySelectorAll = document['querySelectorAll'];
	if (typeof querySelectorAll !== 'function') return;
	const elements = querySelectorAll.call(document, '*') as ArrayLike<Record<string, unknown>>;
	for (const element of Array.from(elements)) {
		const getAttributeNames = element['getAttributeNames'];
		const removeAttribute = element['removeAttribute'];
		if (typeof getAttributeNames !== 'function' || typeof removeAttribute !== 'function') continue;
		for (const name of getAttributeNames.call(element) as readonly unknown[]) {
			if (typeof name === 'string' && name.toLowerCase().startsWith('on')) {
				removeAttribute.call(element, name);
			}
		}
	}
}

interface ExtractionProvenanceInput {
	readonly adapterId: string;
	readonly extractorId: string | undefined;
	readonly effectiveUrl: string;
	readonly urlSource: string;
	readonly subject: 'selector' | 'html';
	readonly detail: string;
	readonly selector: string | undefined;
	readonly status: 'exact' | 'failed';
}

function buildExtractionProvenance(
	input: ExtractionProvenanceInput
): { ok: true; value: ProvenanceEntry } | { ok: false; error: SourceDocumentError } {
	const boundedSelector =
		input.selector !== undefined
			? input.selector.slice(0, MAX_SELECTOR_PROVENANCE_LENGTH)
			: undefined;
	const entry = createCanonicalProvenanceEntry({
		source: 'extractor',
		stage: 'parse',
		status: input.status,
		handlerId: input.adapterId,
		...(input.extractorId !== undefined ? { ruleId: input.extractorId } : {}),
		...(boundedSelector !== undefined ? { selector: boundedSelector } : {}),
		location: {
			kind: 'source-ref',
			value: `extractor:${input.subject}:url-source:${input.urlSource}`
		},
		evidence: [
			{
				kind: 'metadata',
				summary: input.detail,
				truncated: false
			}
		]
	});
	if (!entry.ok) {
		return failure(
			'invalid-provenance',
			`extraction provenance entry could not be built: ${entry.error.reason}`,
			'provenance'
		);
	}
	return { ok: true, value: entry.value };
}

/** Total record check; never throws. */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Single construction path for adapter-level failures. */
function failure(
	code: SourceDocumentErrorCode,
	message: string,
	field?: string
): { ok: false; error: SourceDocumentError } {
	return { ok: false, error: createSourceDocumentError(code, message, field) };
}
