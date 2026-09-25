/**
 * RFC-6101 Story A — the hard-fork `read` API.
 *
 * `read(input, options)` reads an HTML string (via the injected `parseHtml`
 * port) or a standard `Document` into the frozen hard-fork Profile. The
 * input first crosses the new source contract: it is adopted into an
 * exclusively-owned `SourceDocument` (RFC-4101) before extraction, so the
 * source boundary — not the application layer — owns the working document.
 *
 * Hard-fork contract decisions frozen here:
 * - No `DefuddleResponse` ever escapes: the extraction algorithm (still the
 *   migrated P2 pipeline until the new orchestrator replaces it in later
 *   stories) is an internal implementation detail; only the new Profile
 *   union is public.
 * - Old inputs are rejected explicitly (`LEGACY_INPUT_REJECTED`), never
 *   coerced; a `Document` handed over twice is rejected with
 *   `SOURCE_OWNERSHIP_CONFLICT` (exclusive DOM ownership is retained).
 * - No compatibility gate, no legacy mode toggle, no rollback path.
 *
 * Module constraints: DOM-facing only through the injected input `Document`
 * or the injected `parseHtml` port; no host globals; every returned value
 * is frozen; expected failures never throw.
 */

import { createApplicationExtraction } from '../application/extract';
import { buildValidatedContentProfile } from '../stages/normalize/build-content';
import { createDomSourceDocument } from '../sources/dom-adapter';
import { isValidAbsoluteUrl, type UrlSource } from '../core/input/contracts';
import { createHardForkError, looksLikeLegacyInput } from './errors';
import type {
	HardForkErrorCode,
	HardForkIssue,
} from './errors';
import type {
	HardForkReadOptions,
	HardForkReadResult,
} from './contracts';

/** Structural check for a `Document`-shaped value (no concrete class). */
function isDocumentLike(value: unknown): value is Document {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as { nodeType?: unknown; querySelector?: unknown };
	return candidate.nodeType === 9 && typeof candidate.querySelector === 'function';
}

/** Re-root profile-boundary issues under `/profile`. */
function reRootProfileIssues(
	issues: readonly HardForkIssue[],
): readonly HardForkIssue[] {
	return issues.map((issue) => ({
		code: issue.code,
		path: issue.path === '$' ? '/profile' : `/profile${issue.path}`,
		message: issue.message,
	}));
}

function failure(
	code: HardForkErrorCode,
	message: string,
	issues: readonly HardForkIssue[],
): HardForkReadResult {
	const error = createHardForkError(code, message, issues);
	return Object.freeze({
		status: 'failure' as const,
		error,
		issues: error.issues,
	});
}

/**
 * Read one document into a frozen hard-fork Profile.
 *
 * Ownership: on success the supplied `Document` is exclusively owned by the
 * engine-side `SourceDocument`; passing the same document again fails with
 * `SOURCE_OWNERSHIP_CONFLICT`. Callers needing repeated reads must parse
 * the HTML again.
 */
export async function readDocument(
	input: unknown,
	options?: unknown,
): Promise<HardForkReadResult> {
	// --- Options validation (closed set, fail-closed) ---------------------
	let optionsRecord: HardForkReadOptions | undefined;
	if (options !== undefined) {
		if (
			typeof options !== 'object' ||
			options === null ||
			Array.isArray(options)
		) {
			return failure('READ_INPUT_INVALID', 'read options must be an object', [
				{ code: 'options-not-an-object', path: '/options', message: 'read options must be a plain object' },
			]);
		}
		optionsRecord = options as HardForkReadOptions;
		for (const key of Object.keys(optionsRecord as object)) {
			if (key !== 'url' && key !== 'diagnostics' && key !== 'parseHtml') {
				return failure('READ_INPUT_INVALID', 'read options contain an unknown property', [
					{ code: 'options-unexpected-property', path: `/options/${key}`, message: `unexpected read option '${key}'` },
				]);
			}
		}
		if (optionsRecord.url !== undefined && typeof optionsRecord.url !== 'string') {
			return failure('READ_INPUT_INVALID', 'url must be a string', [
				{ code: 'url-not-string', path: '/options/url', message: 'url must be a string' },
			]);
		}
		if (optionsRecord.diagnostics !== undefined && typeof optionsRecord.diagnostics !== 'boolean') {
			return failure('READ_INPUT_INVALID', 'diagnostics must be a boolean', [
				{ code: 'diagnostics-not-boolean', path: '/options/diagnostics', message: 'diagnostics must be a boolean' },
			]);
		}
		if (
			optionsRecord.parseHtml !== undefined &&
			typeof optionsRecord.parseHtml !== 'function'
		) {
			return failure('READ_INPUT_INVALID', 'parseHtml must be a function', [
				{ code: 'parse-html-not-a-function', path: '/options/parseHtml', message: 'parseHtml must be a function' },
			]);
		}
	}

	// --- Input validation (explicit legacy rejection) ---------------------
	let doc: Document;
	if (typeof input === 'string') {
		const parseHtml = optionsRecord?.parseHtml;
		if (parseHtml === undefined) {
			return failure('READ_INPUT_INVALID', 'a parser port is required for string input', [
				{ code: 'parse-html-required', path: '/options/parseHtml', message: 'pass a parseHtml port for string input' },
			]);
		}
		try {
			doc = parseHtml(input, optionsRecord?.url);
		} catch {
			return failure('READ_FAILED', 'the input HTML could not be parsed', [
				{ code: 'parse-failed', path: '/input', message: 'parseHtml threw while parsing the input' },
			]);
		}
		if (!isDocumentLike(doc)) {
			return failure('READ_INPUT_INVALID', 'parseHtml did not return a Document', [
				{ code: 'parse-html-not-a-document', path: '/input', message: 'parseHtml must return a Document' },
			]);
		}
	} else if (isDocumentLike(input)) {
		doc = input;
	} else if (looksLikeLegacyInput(input)) {
		return failure('LEGACY_INPUT_REJECTED', 'legacy response inputs are not part of the hard-fork contract', [
			{ code: 'legacy-response-rejected', path: '/input', message: 'pass an HTML string or a Document; legacy DefuddleResponse objects are rejected' },
		]);
	} else {
		return failure('READ_INPUT_INVALID', 'read input must be an HTML string or a Document', [
			{ code: 'input-not-string-or-document', path: '/input', message: 'read input must be an HTML string or a Document' },
		]);
	}

	// --- Source boundary: exclusive adoption into a SourceDocument --------
	const explicitUrl =
		optionsRecord?.url !== undefined && optionsRecord.url !== ''
			? optionsRecord.url
			: undefined;
	const documentUrl = typeof doc.URL === 'string' ? doc.URL : '';
	let effectiveUrl: string | undefined;
	let urlSource: UrlSource;
	if (explicitUrl !== undefined && isValidAbsoluteUrl(explicitUrl)) {
		effectiveUrl = explicitUrl;
		urlSource = 'explicit';
	} else if (
		documentUrl !== '' &&
		documentUrl !== 'about:blank' &&
		isValidAbsoluteUrl(documentUrl)
	) {
		effectiveUrl = documentUrl;
		urlSource = 'document';
	} else {
		effectiveUrl = undefined;
		urlSource = 'none';
	}
	// RFC-6201 Story B: a Document with neither an explicit URL nor a valid
	// own URL (e.g. JSDOM's about:blank) has no source identity. Reject it
	// here, before the source boundary, so acceptance does not depend on the
	// host DOM's structural quirks (linkedom happens to reject; JSDOM accepts).
	if (urlSource === 'none') {
		return failure('READ_INPUT_INVALID', 'the supplied Document failed the source contract check', [
			{
				code: 'source-wrong-type',
				path: '/input',
				message: 'the supplied Document failed the structural source port check',
			},
		]);
	}
	// Normalize linkedom's URL port: when an explicit URL won, linkedom may
	// still expose doc.URL as null/undefined instead of a string. The source
	// contract expects a string URL; set it via Reflect and let the contract
	// fail structurally if the host DOM rejects the assignment.
	if (urlSource === 'explicit' && typeof doc.URL !== 'string') {
		Reflect.set(doc, 'URL', effectiveUrl);
	}

	const source = createDomSourceDocument({
		document: doc,
		effectiveUrl,
		urlSource,
	});
	if (source.ok !== true) {
		const code = source.error.code;
		const ownership = code === 'shared-ownership';
		return failure(
			ownership ? 'SOURCE_OWNERSHIP_CONFLICT' : 'READ_INPUT_INVALID',
			ownership
				? 'the supplied Document is already owned by another SourceDocument'
				: 'the supplied Document failed the source contract check',
			[
				{
					code: `source-${code}`,
					path: '/input',
					message: ownership
						? 'documents are exclusively owned; re-parse the HTML instead of reusing a Document'
						: 'the supplied Document failed the structural source port check',
				},
			],
		);
	}
	// The source contract intentionally exposes only the DOM-free URL port;
	// this hard-fork host has already validated the same object as a Document.
	const ownedDocument = source.value.document as Document;

	// --- Extraction (canonical boundary; no legacy response escapes) -------
	// Extraction and profile validation are engine contracts: unexpected
	// invariant/dependency errors intentionally propagate to the caller.
	// The application extraction use case is invoked directly; the legacy
	// `Defuddle` facade is not part of the hard-fork dependency graph. The
	// use case clones the adopted document, so SourceDocument ownership and
	// exclusive-adoption semantics are unaffected.
	//
	// RFC-6201 Story B: extraction is consumed through the canonical
	// boundary (`extractCanonicalAsync`). The legacy `DefuddleResponse` is
	// projected once inside that method and never reaches this module.
	const extraction = createApplicationExtraction({
		document: ownedDocument,
		url: effectiveUrl,
		options: {
			url: effectiveUrl,
			debug: optionsRecord?.diagnostics === true,
		},
	});
	const canonical = await extraction.extractCanonicalAsync();
	if (canonical.status === 'failure') {
		// The canonical boundary maps cooperative cancellation to the
		// failure union (defensive `invalid-result` included); invariant
		// and dependency errors still throw from the extraction above.
		return failure(
			'READ_FAILED',
			canonical.message,
			[
				{
					code: 'canonical-extraction-failed',
					path: '/content',
					message: canonical.message,
				},
			],
		);
	}
	const built = buildValidatedContentProfile(ownedDocument, canonical.contentHtml, {
		title: canonical.metadata.title,
		description: canonical.metadata.description,
		author: canonical.metadata.author,
		published: canonical.metadata.published,
		site: canonical.metadata.site,
	});
	if (built.status === 'failure') {
		return failure(
			'PROFILE_INVALID',
			'the extracted content failed hard-fork profile validation',
			reRootProfileIssues(built.issues),
		);
	}

	const diagnostics =
		optionsRecord?.diagnostics === true
			? Object.freeze(
					(canonical.diagnostics ?? []).map((diagnostic) =>
						Object.freeze({ ...diagnostic }),
					),
				)
			: Object.freeze([]);

	return Object.freeze({
		status: 'success' as const,
		profile: built.profile,
		diagnostics,
	});
}
