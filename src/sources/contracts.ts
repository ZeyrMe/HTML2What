/**
 * RFC-4101 Story A — SourceDocument contracts.
 *
 * The unified, neutral representation every source (plain DOM, site
 * extractor, platform API) produces before `recover -> filter -> normalize`.
 * A `SourceDocument` is the trust boundary of the engine: it carries an
 * engine-owned working `DomDocument` port plus structured source metadata
 * (kind, effective URL, completeness with checkable missing reasons, and
 * provenance entries). It must never carry Markdown or a Profile disguised
 * as source content — both are rejected by validation.
 *
 * Module constraints:
 * - Pure data + total runtime validation. Never throws on user-shaped
 *   input; all failures are structured results.
 * - DOM-free: no host globals, no concrete linkedom/JSDOM/browser classes.
 *   The working document is a minimal structural port implemented by DOM
 *   adapters elsewhere; this module only checks its minimal shape.
 * - No imports of concrete extractors, exporters, fetch implementations, or
 *   browser extension APIs. The only dependencies are pure contract modules.
 * - Closed schemas: undeclared input fields are rejected, so payloads like
 *   `markdown: '...'` or `profile: {...}` can never sneak through as
 *   declared data; enum values are closed sets checked exhaustively.
 * - All emitted plain-data values are deep-frozen. The owned document port
 *   itself is intentionally NOT frozen (downstream stages must be able to
 *   mutate the working DOM); ownership is enforced by the registry below.
 *
 * Ownership (RFC-4101): `createSourceDocument` takes exclusive ownership of
 * the supplied document. A document already owned by another
 * `SourceDocument` is rejected (`shared-ownership`), so callers and adapters
 * cannot keep a shared reference through two documents. The registry is a
 * module-private sidecar `WeakSet` keyed per document object — the pattern
 * explicitly sanctioned by the engineering constraints for cross-cutting
 * sidecar state — and holds no business data.
 */

import {
	createCanonicalProvenanceEntry,
	isValidProvenanceId,
	type ProvenanceEntry,
} from '../diagnostics/provenance';
import { isValidAbsoluteUrl, type UrlSource } from '../core/input/contracts';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Closed set of source kinds. Exactly one pipeline consumes all three.
 * - `'dom'`: the caller-supplied working document (default path).
 * - `'extractor'`: a legacy site extractor's content output.
 * - `'api'`: a platform API response converted to a working document.
 */
export type SourceKind = 'dom' | 'extractor' | 'api';

/**
 * Closed set of completeness values.
 * - `'complete'`: the source claims full content; no missing reasons allowed.
 * - `'partial'`: some content is known missing; at least one missing reason
 *   is required.
 * - `'unknown'`: completeness could not be determined; missing reasons
 *   optional.
 */
export type SourceCompleteness = 'complete' | 'partial' | 'unknown';

/**
 * Closed set of checkable missing reasons, explaining why completeness is
 * not `'complete'`. Kept small and machine-readable; never a free-text field.
 * - `'unauthorized'`: the source required credentials/permission that were
 *   not granted.
 * - `'network-error'`: the fetch/transport failed.
 * - `'incomplete-data'`: the source itself reported truncated or partial
 *   data.
 * - `'unavailable'`: the capability exists but was not usable in this
 *   environment (disabled, missing port, unsupported input).
 */
export type SourceMissingReason =
	| 'unauthorized'
	| 'network-error'
	| 'incomplete-data'
	| 'unavailable';

/**
 * Minimal working-document port owned by a `SourceDocument`. Structural on
 * purpose: linkedom, JSDOM, happy-dom, and browser documents all satisfy it
 * without binding this module to any concrete DOM implementation. The
 * `URL` property is the document's own address, used to cross-check the
 * recorded effective URL.
 */
export interface SourceDomDocument {
	readonly URL: string;
}

/** Structured source metadata carried beside the owned document. */
export interface SourceInfo {
	readonly kind: SourceKind;
	/** Effective URL of the content; empty string when none is known. */
	readonly effectiveUrl: string;
	/** Where `effectiveUrl` came from; `'none'` mirrors RFC-2101. */
	readonly urlSource: UrlSource;
	/** Identifier of the adapter that produced this document, if any. */
	readonly adapterId?: string;
}

/** The unified source contract (RFC-4101). Plain data except `document`. */
export interface SourceDocument {
	/** Working document exclusively owned by this `SourceDocument`. */
	readonly document: SourceDomDocument;
	readonly source: SourceInfo;
	readonly completeness: SourceCompleteness;
	/** Checkable reasons; empty unless completeness is not `'complete'`. */
	readonly missingReasons: readonly SourceMissingReason[];
	/** Data-lineage entries (RFC-3302 canonical shape, referenced by id). */
	readonly provenance: readonly ProvenanceEntry[];
}

/**
 * DOM-free string map carried by extractor outputs (variables and
 * extracted content). Readonly on purpose: the source layer only reads
 * these values; the legacy mutable map stays structurally assignable to
 * it without importing any legacy type.
 */
export interface SourceExtractorVariables {
	readonly [key: string]: string;
}

/**
 * DOM-free structural view of a legacy site extractor's result (the
 * historical result shape with content, contentHtml, contentSelector,
 * extractedContent, and variables) that the source layer programs against
 * instead of importing legacy extractor type plumbing. The legacy shape
 * stays structurally assignable here (mutable fields satisfy the readonly
 * members). `content` is optional because the source layer consumes only
 * `contentHtml`/`contentSelector`; neither field ever drags DOM types in.
 */
export interface SourceExtractorOutput {
	readonly content?: string;
	readonly contentHtml: string;
	readonly contentSelector?: string;
	readonly extractedContent?: SourceExtractorVariables;
	readonly variables?: SourceExtractorVariables;
}

/** Runner capabilities accepted by the source boundary. */
export interface SourceExtractorOptions {
	readonly includeReplies?: boolean | 'extractors';
	readonly language?: string;
	readonly fetch?: typeof globalThis.fetch;
}

/**
 * Structural, source-owned view of a concrete site extractor instance
 * (RFC-6201 Story B/D registry structural boundary increment).
 *
 * This is the exact runtime surface the registry and the runner actually
 * need: the two extractability probes, the async-preference flag, the two
 * extraction entry points, and the class name (for the stable extractor id
 * derivation). Concrete extractors may still be implemented by extending
 * the legacy `BaseExtractor`; this interface only fixes the structural
 * contract the registry returns and the runner consumes, so no concrete
 * extractor class ever crosses the registry boundary by name.
 */
export interface SourceExtractor {
	/** Synchronous extractability probe (registry sync lookup predicate). */
	canExtract(): boolean;
	/** Async extractability probe (registry async lookup predicate). */
	canExtractAsync(): boolean;
	/** Whether the async path is strictly preferred over sync. */
	prefersAsync(): boolean;
	/** Synchronous extraction. */
	extract(): SourceExtractorOutput;
	/** Async extraction; defaults to the sync path in the base contract. */
	extractAsync(): Promise<SourceExtractorOutput>;
	/** Class identity, exposed only as a name for the stable id derivation. */
	readonly constructor: { readonly name: string };
}

/**
 * Constructor of a structural `SourceExtractor`, mirroring the historical
 * registry construction arguments exactly. `BaseExtractor` subclasses are
 * structurally assignable to this shape, so registered concrete extractors
 * keep compiling unchanged.
 */
export type SourceExtractorConstructor = new (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
) => SourceExtractor;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Closed set of stable, machine-readable validation error codes.
 * - `'not-an-object'`: the input is not a plain object.
 * - `'undeclared-field'`: the input carries a field outside the closed
 *   schema (e.g. an attempted `markdown`/`profile` payload).
 * - `'impostor-content'`: Markdown text or a Profile-shaped object was
 *   passed where the working document belongs.
 * - `'missing-required-field'`: a required field is absent.
 * - `'wrong-type'`: a field has the wrong type/shape.
 * - `'unknown-kind'` / `'unknown-completeness'` / `'unknown-missing-reason'`
 *   / `'unknown-url-source'`: enum values outside the closed sets.
 * - `'invalid-url'`: `effectiveUrl` is non-empty but not an absolute URL.
 * - `'missing-reason-required'`: `partial` completeness without a reason.
 * - `'missing-reason-forbidden'`: `complete` completeness with reasons.
 * - `'too-many-missing-reasons'` / `'too-many-provenance'`: budget exceeded.
 * - `'invalid-provenance'`: a provenance entry is not canonical RFC-3302
 *   shape (re-validated via its total constructor).
 * - `'shared-ownership'`: the document is already owned by another
 *   `SourceDocument`.
 */
export type SourceDocumentErrorCode =
	| 'not-an-object'
	| 'undeclared-field'
	| 'impostor-content'
	| 'missing-required-field'
	| 'wrong-type'
	| 'unknown-kind'
	| 'unknown-completeness'
	| 'unknown-missing-reason'
	| 'unknown-url-source'
	| 'invalid-url'
	| 'missing-reason-required'
	| 'missing-reason-forbidden'
	| 'too-many-missing-reasons'
	| 'too-many-provenance'
	| 'invalid-provenance'
	| 'shared-ownership';

/** Structured, stable validation error. Never throw raw errors for bad input. */
export interface SourceDocumentError {
	readonly code: SourceDocumentErrorCode;
	readonly field?: string;
	readonly message: string;
}

/** Discriminated result; check `ok` before reading `value`/`error`. */
export type SourceDocumentResult =
	| { readonly ok: true; readonly value: SourceDocument }
	| { readonly ok: false; readonly error: SourceDocumentError };

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** Maximum missing reasons per document. */
export const MAX_SOURCE_MISSING_REASONS = 8;

/** Maximum provenance entries per document. */
export const MAX_SOURCE_PROVENANCE_ENTRIES = 64;

/** Maximum adapter id length. */
export const MAX_SOURCE_ADAPTER_ID_LENGTH = 128;

const SOURCE_KINDS = new Set<string>(['dom', 'extractor', 'api']);

const SOURCE_COMPLETENESS = new Set<string>(['complete', 'partial', 'unknown']);

const SOURCE_MISSING_REASONS = new Set<string>([
	'unauthorized',
	'network-error',
	'incomplete-data',
	'unavailable',
]);

const URL_SOURCES = new Set<string>(['explicit', 'document', 'fallback', 'none']);

/** Declared constructor fields; anything else (e.g. `markdown`) is rejected. */
const DECLARED_FIELDS = new Set<string>([
	'document',
	'kind',
	'effectiveUrl',
	'urlSource',
	'adapterId',
	'completeness',
	'missingReasons',
	'provenance',
]);

/**
 * Payload keys that can never be part of a source document. Passing any of
 * them is an attempt to smuggle Markdown or a Profile past the trust
 * boundary and is reported as `impostor-content`, not a generic typo.
 */
const IMPOSTOR_PAYLOAD_KEYS = new Set<string>([
	'markdown',
	'markdownHtml',
	'md',
	'profile',
	'profileNode',
	'profileNodes',
]);

/** Discriminator values marking Profile-shaped objects passed as documents. */
const IMPOSTOR_DOCUMENT_KINDS = new Set<string>(['profile', 'markdown']);

// ---------------------------------------------------------------------------
// Ownership registry (sidecar, per-document, no business data)
// ---------------------------------------------------------------------------

const ownedDocuments = new WeakSet<object>();

// ---------------------------------------------------------------------------
// Construction & validation
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Structural type guard for the minimal working-document port. */
function isSourceDomDocument(value: unknown): value is SourceDomDocument {
	return isRecord(value) && typeof value['URL'] === 'string';
}

/** Serialize an already shape-checked provenance candidate in canonical order. */
function serializeProvenanceCandidate(entry: Record<string, unknown>): string {
	const output: Record<string, unknown> = {
		id: entry['id'],
		kind: entry['kind'],
		source: entry['source'],
		stage: entry['stage'],
		status: entry['status'],
	};
	for (const field of ['ruleId', 'handlerId', 'selector'] as const) {
		if (entry[field] !== undefined) output[field] = entry[field];
	}
	const location = entry['location'];
	if (isRecord(location)) {
		output['location'] = { kind: location['kind'], value: location['value'] };
	}
	const evidence = entry['evidence'];
	if (Array.isArray(evidence)) {
		output['evidence'] = evidence.map((item) => {
			if (!isRecord(item)) return item;
			return {
				kind: item['kind'],
				summary: item['summary'],
				truncated: item['truncated'],
			};
		});
	}
	return JSON.stringify(output);
}

function error(
	code: SourceDocumentErrorCode,
	message: string,
	field?: string,
): SourceDocumentResult {
	return {
		ok: false,
		error: Object.freeze({
			code,
			message,
			...(field !== undefined ? { field } : {}),
		}),
	};
}

/** Construct a frozen, structured `SourceDocumentError`. */
export function createSourceDocumentError(
	code: SourceDocumentErrorCode,
	message: string,
	field?: string,
): SourceDocumentError {
	return Object.freeze({ code, message, ...(field !== undefined ? { field } : {}) });
}

/** Stable accessor for the error code. */
export function getSourceDocumentErrorCode(err: SourceDocumentError): SourceDocumentErrorCode {
	return err.code;
}

/**
 * Build one validated, deep-frozen (plain-data parts) `SourceDocument` from
 * an `unknown` input, taking exclusive ownership of `input.document`.
 *
 * Total: rejects (never throws) non-objects, undeclared fields (which covers
 * Markdown/Profile payloads), Profile- or Markdown-shaped documents, wrong
 * types, unknown enum values, inconsistent completeness/missing-reason
 * pairs, non-canonical provenance entries, and documents already owned by
 * another `SourceDocument`. On success the document is registered as owned.
 */
export function createSourceDocument(input: unknown): SourceDocumentResult {
	try {
		if (!isRecord(input)) {
			return error('not-an-object', 'source document input must be an object');
		}

		for (const key of Object.keys(input)) {
			if (IMPOSTOR_PAYLOAD_KEYS.has(key)) {
				return error(
					'impostor-content',
					`source documents cannot carry '${key}'; Markdown and Profile must not impersonate source content`,
					key,
				);
			}
			if (!DECLARED_FIELDS.has(key)) {
				return error('undeclared-field', `undeclared field '${key}'`, key);
			}
		}

		// Working document: minimal structural port check.
		const rawDocument = input['document'];
		if (rawDocument === undefined) {
			return error('missing-required-field', 'document is required', 'document');
		}
		if (typeof rawDocument === 'string') {
			return error(
				'impostor-content',
				'document must be a DOM document port, not a string (Markdown is not source content)',
				'document',
			);
		}
		if (
			isRecord(rawDocument) &&
			typeof rawDocument['kind'] === 'string' &&
			IMPOSTOR_DOCUMENT_KINDS.has(rawDocument['kind'])
		) {
			return error(
				'impostor-content',
				`document has impostor kind '${rawDocument['kind']}'; Profile/Markdown cannot act as a source document`,
				'document',
			);
		}
		if (!isSourceDomDocument(rawDocument)) {
			if (isRecord(rawDocument) && IMPOSTOR_DOCUMENT_KINDS.has(String(rawDocument['kind']))) {
				return error(
					'impostor-content',
					`document has impostor kind '${String(rawDocument['kind'])}'; Profile/Markdown cannot act as a source document`,
					'document',
				);
			}
			return error(
				'wrong-type',
				'document must be an object with a string URL property',
				'document',
			);
		}
		const documentPort: SourceDomDocument = rawDocument;

		// Ownership: exclusive, registry-checked, registered only after all
		// other validation passes so rejected inputs do not leak ownership.
		if (ownedDocuments.has(rawDocument)) {
			return error(
				'shared-ownership',
				'document is already owned by another SourceDocument; adapters must hand over a private clone',
				'document',
			);
		}

		// Source kind.
		const kind = input['kind'];
		if (kind === undefined) {
			return error('missing-required-field', 'kind is required', 'kind');
		}
		if (typeof kind !== 'string' || !SOURCE_KINDS.has(kind)) {
			return error('unknown-kind', 'kind must be one of dom|extractor|api', 'kind');
		}

		// Effective URL.
		const effectiveUrl = input['effectiveUrl'];
		if (effectiveUrl === undefined) {
			return error('missing-required-field', 'effectiveUrl is required', 'effectiveUrl');
		}
		if (typeof effectiveUrl !== 'string') {
			return error('wrong-type', 'effectiveUrl must be a string', 'effectiveUrl');
		}
		if (effectiveUrl !== '' && !isValidAbsoluteUrl(effectiveUrl)) {
			return error(
				'invalid-url',
				'effectiveUrl must be an absolute URL when non-empty',
				'effectiveUrl',
			);
		}

		// URL source.
		const urlSourceRaw = input['urlSource'];
		let urlSource: UrlSource = 'document';
		if (urlSourceRaw !== undefined) {
			if (typeof urlSourceRaw !== 'string' || !URL_SOURCES.has(urlSourceRaw)) {
				return error(
					'unknown-url-source',
					'urlSource must be one of explicit|document|fallback|none',
					'urlSource',
				);
			}
			urlSource = urlSourceRaw as UrlSource;
		}

		// Adapter id.
		const adapterIdRaw = input['adapterId'];
		let adapterId: string | undefined;
		if (adapterIdRaw !== undefined) {
			if (typeof adapterIdRaw !== 'string') {
				return error('wrong-type', 'adapterId must be a string', 'adapterId');
			}
			adapterId = adapterIdRaw.replace(/[\u0000-\u001F\u007F]/g, '').slice(
				0,
				MAX_SOURCE_ADAPTER_ID_LENGTH,
			);
		}

		// Completeness.
		const completeness = input['completeness'];
		if (completeness === undefined) {
			return error('missing-required-field', 'completeness is required', 'completeness');
		}
		if (
			typeof completeness !== 'string' ||
			!SOURCE_COMPLETENESS.has(completeness)
		) {
			return error(
				'unknown-completeness',
				'completeness must be one of complete|partial|unknown',
				'completeness',
			);
		}

		// Missing reasons: checkable, closed, consistent with completeness.
		const rawReasons = input['missingReasons'];
		let missingReasons: SourceMissingReason[] = [];
		if (rawReasons !== undefined) {
			if (!Array.isArray(rawReasons)) {
				return error('wrong-type', 'missingReasons must be an array', 'missingReasons');
			}
			if (rawReasons.length > MAX_SOURCE_MISSING_REASONS) {
				return error(
					'too-many-missing-reasons',
					`missingReasons exceeds ${MAX_SOURCE_MISSING_REASONS} entries`,
					'missingReasons',
				);
			}
			for (const reason of rawReasons) {
				if (typeof reason !== 'string' || !SOURCE_MISSING_REASONS.has(reason)) {
					return error(
						'unknown-missing-reason',
						'missingReason values must be unauthorized|network-error|incomplete-data|unavailable',
						'missingReasons',
					);
				}
			}
			missingReasons = rawReasons as SourceMissingReason[];
		}
		if (completeness === 'partial' && missingReasons.length === 0) {
			return error(
				'missing-reason-required',
				"completeness 'partial' requires at least one missing reason",
				'missingReasons',
			);
		}
		if (completeness === 'complete' && missingReasons.length > 0) {
			return error(
				'missing-reason-forbidden',
				"completeness 'complete' must not carry missing reasons",
				'missingReasons',
			);
		}

		// Provenance: canonical RFC-3302 entries only, re-validated through
		// the total constructor and matched by stable id.
		const rawProvenance = input['provenance'];
		let provenance: ProvenanceEntry[] = [];
		if (rawProvenance !== undefined) {
			if (!Array.isArray(rawProvenance)) {
				return error('wrong-type', 'provenance must be an array', 'provenance');
			}
			if (rawProvenance.length > MAX_SOURCE_PROVENANCE_ENTRIES) {
				return error(
					'too-many-provenance',
					`provenance exceeds ${MAX_SOURCE_PROVENANCE_ENTRIES} entries`,
					'provenance',
				);
			}
			for (const entry of rawProvenance) {
				if (!isRecord(entry)) {
					return error(
						'invalid-provenance',
						'provenance entries must be canonical RFC-3302 entries with a valid stable id',
						'provenance',
					);
				}
				const { id, kind: entryKind, ...entryInput } = entry;
				const canonical = createCanonicalProvenanceEntry(entryInput);
				if (
					!canonical.ok ||
					entryKind !== 'provenance' ||
					typeof id !== 'string' ||
					!isValidProvenanceId(id) ||
					canonical.value.id !== id ||
					JSON.stringify(canonical.value) !== serializeProvenanceCandidate(entry)
				) {
					return error(
						'invalid-provenance',
						'provenance entries must be canonical RFC-3302 entries with a valid stable id',
						'provenance',
					);
				}
				provenance.push(canonical.value);
			}
		}

		const sourceInfo: SourceInfo = Object.freeze({
			kind: kind as SourceKind,
			effectiveUrl,
			urlSource,
			...(adapterId !== undefined ? { adapterId } : {}),
		});

		// Shallow freeze only: the working document port must stay mutable for
		// downstream stages; every plain-data field is already frozen above
		// (source info) or frozen here without recursion into the document.
		const value: SourceDocument = Object.freeze({
			document: documentPort,
			source: sourceInfo,
			completeness: completeness as SourceCompleteness,
			missingReasons: Object.freeze(missingReasons.slice()),
			provenance: Object.freeze(provenance.slice()),
		});

		ownedDocuments.add(rawDocument);
		return { ok: true, value };
	} catch {
		return error('wrong-type', 'source document construction failed unexpectedly');
	}
}

/** Whether a document object is already owned by some `SourceDocument`. */
export function isOwnedSourceDocument(document: object): boolean {
	return ownedDocuments.has(document);
}

// ---------------------------------------------------------------------------
// Stable serialization
// ---------------------------------------------------------------------------

/**
 * Serialize a source document's metadata deterministically as a summary.
 * The owned working document is never serialized — only its URL string is
 * summarized. Field order is fixed; optional fields are emitted only when
 * defined. Safe for golden tests.
 */
export function serializeSourceDocumentSummary(document: SourceDocument): string {
	return JSON.stringify({
		kind: 'source-document',
		sourceKind: document.source.kind,
		effectiveUrl: document.source.effectiveUrl,
		urlSource: document.source.urlSource,
		...(document.source.adapterId !== undefined
			? { adapterId: document.source.adapterId }
			: {}),
		completeness: document.completeness,
		missingReasons: document.missingReasons,
		provenanceIds: document.provenance.map((entry) => entry.id),
		documentUrl: document.document.URL,
	});
}
