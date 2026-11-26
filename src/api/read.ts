/**
 * Shared read boundary for Node and browser hosts.
 * Validates options before parsing, adopts the source once, runs extraction
 * on working clones, and constructs the validated Profile exactly once.
 * Expected input failures are data; unexpected engine errors propagate.
 */

import { validateSiteRules, validateRuleSelectors } from '../rules/validate';
import { resolveSiteRules } from '../rules/match';
import type { SiteRule } from '../rules/contracts';
import { createApplicationExtraction } from '../application/extract';
import { buildValidatedContentProfile } from '../stages/normalize/build-content';
import { createDomSourceDocument } from '../sources/dom-adapter';
import { isValidAbsoluteUrl, type UrlSource } from '../core/input/contracts';
import { createApiError, looksLikeLegacyInput } from './errors';
import type {
	ApiErrorCode,
	ApiIssue,
} from './errors';
import type {
	ReadOptions,
	ReadResult,
} from './contracts';

/** Structural check for a `Document`-shaped value (no concrete class). */
function isDocumentLike(value: unknown): value is Document {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as { nodeType?: unknown; querySelector?: unknown };
	return candidate.nodeType === 9 && typeof candidate.querySelector === 'function';
}

/** Re-root profile-boundary issues under `/profile`. */
function reRootProfileIssues(
	issues: readonly ApiIssue[],
): readonly ApiIssue[] {
	return issues.map((issue) => ({
		code: issue.code,
		path: issue.path === '$' ? '/profile' : `/profile${issue.path}`,
		message: issue.message,
	}));
}

function failure(
	code: ApiErrorCode,
	message: string,
	issues: readonly ApiIssue[],
): ReadResult {
	const error = createApiError(code, message, issues);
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
	loadDefaultParser?: () => Promise<NonNullable<ReadOptions['parseHtml']>>,
): Promise<ReadResult> {
	// --- Options validation (closed set, fail-closed) ---------------------
	let optionsRecord: ReadOptions | undefined;
	let rules: readonly SiteRule[] = [];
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
		optionsRecord = options as ReadOptions;
		for (const key of Object.keys(optionsRecord as object)) {
			if (key !== 'url' && key !== 'diagnostics' && key !== 'parseHtml' && key !== 'rules') {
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

	if (optionsRecord?.rules !== undefined) {
		const validation = validateSiteRules(optionsRecord.rules);
		if (!validation.ok) return failure('READ_INPUT_INVALID', 'invalid site rules', [validation.issue]);
		rules = validation.rules;
	}

	// --- Input validation (explicit legacy rejection) ---------------------
	let doc: Document;
	if (typeof input === 'string') {
		try {
			const parseHtml = optionsRecord?.parseHtml ?? await loadDefaultParser?.();
			if (parseHtml === undefined) {
				return failure('READ_INPUT_INVALID', 'a parser port is required for string input', [
					{ code: 'parse-html-required', path: '/options/parseHtml', message: 'pass a parseHtml port for string input' },
				]);
			}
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
	const selectorIssue = validateRuleSelectors(rules, selector => doc.querySelector(selector));
	if (selectorIssue) return failure('READ_INPUT_INVALID', 'invalid rule selector', [selectorIssue]);
	const resolvedRules = resolveSiteRules(rules, effectiveUrl ?? '', selector => doc.querySelector(selector) !== null);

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

	// Extraction owns working clones; this boundary alone constructs the Profile.
	const extraction = createApplicationExtraction({
		document: ownedDocument,
		url: effectiveUrl,
		options: {
			url: effectiveUrl,
			debug: optionsRecord?.diagnostics === true,
			...(resolvedRules.ids.length === 0 ? {} : { domRules: resolvedRules }),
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
		language: canonical.metadata.language,
		image: canonical.metadata.image,
		...(effectiveUrl !== undefined && /^https?:\/\//i.test(effectiveUrl) ? { sourceUrl: effectiveUrl } : {}),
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
					[
						...(canonical.diagnostics ?? []),
						...built.diagnostics,
						...resolvedRules.ids.map(id => ({ code: 'rule-applied', path: '/options/rules', message: id })),
						...resolvedRules.missingContent.map(id => ({ code: 'rule-content-missing', path: '/options/rules', message: id })),
					].map((diagnostic) =>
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
