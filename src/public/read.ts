/**
 * RFC-5301 Story A/B — the public `read` API.
 *
 * `readDocument(input, options)` runs extraction through the canonical
 * application boundary (`createApplicationExtraction` /
 * `extractCanonicalAsync`, RFC-6201 Story D), canonicalizes the normalized
 * content through the Profile boundary (RFC-5102 bridge) and validates it
 * at the RFC-5101 Story B export boundary. Success returns the frozen,
 * deeply-frozen-content `ValidatedDocumentProfile`; every expected failure
 * is a structured `failure` result with a closed-set `PublicApiErrorCode`.
 *
 * Module constraints:
 * - DOM-facing only through injected values: the input `Document` or the
 *   `parseHtml` port in {@link ReadOptions}. No host globals.
 * - Never throws for expected failures; programming errors (engine
 *   contract violations) still throw per RFC-5301.
 */

import { createApplicationExtraction } from '../application/extract';
import { buildValidatedContentProfile } from '../stages/normalize/build-content';
import { createPublicApiFailure, createReadFailedFailure } from './errors';
import type { PublicApiIssue, PublicApiIssueInput } from './errors';
import type { ReadOptions, ReadResult } from './contracts';
import type { CanonicalExtractionDiagnostic } from '../application/contracts/canonical-extraction';

/** Structural check for a `Document`-shaped value (no concrete class). */
function isDocumentLike(value: unknown): value is Document {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as { nodeType?: unknown; querySelector?: unknown };
	return candidate.nodeType === 9 && typeof candidate.querySelector === 'function';
}

/** Re-root RFC-5101 boundary issues under `/profile` for the public API. */
function reRootProfileIssues(
	issues: readonly PublicApiIssueInput[],
): readonly PublicApiIssueInput[] {
	return issues.map((issue) => ({
		code: issue.code,
		path: issue.path === '$' ? '/profile' : `/profile${issue.path}`,
		message: issue.message,
	}));
}

/** Project canonical boundary diagnostics into the public issue shape. */
function projectDiagnostics(
	diagnostics: readonly CanonicalExtractionDiagnostic[],
): readonly PublicApiIssue[] {
	return Object.freeze(
		diagnostics.map((diagnostic) =>
			Object.freeze({
				code: diagnostic.code,
				path: diagnostic.path,
				message: diagnostic.message,
			}),
		),
	);
}

/**
 * Read one document into a frozen validated Document Profile.
 *
 * @param input An HTML string, or a `Document` from any standard DOM
 * implementation (linkedom, JSDOM, happy-dom, the browser).
 * @param options Optional URL, injected `parseHtml` port and flags.
 * @returns A discriminated `ReadResult`; never throws for expected
 * failures (malformed input, unreadable source, Profile validation). Set
 * `options.diagnostics` to opt into projected pipeline diagnostics.
 */
export async function readDocument(
	input: unknown,
	options?: unknown,
): Promise<ReadResult> {
	// --- Input validation (fail-closed, structured) -----------------------
	let optionsRecord: ReadOptions | undefined;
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
			if (
				key !== 'url' &&
				key !== 'useAsync' &&
				key !== 'diagnostics' &&
				key !== 'parseHtml'
			) {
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
		if (optionsRecord.useAsync !== undefined && typeof optionsRecord.useAsync !== 'boolean') {
			return failure('READ_INPUT_INVALID', 'useAsync must be a boolean', [
				{ code: 'use-async-not-boolean', path: '/options/useAsync', message: 'useAsync must be a boolean' },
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

	let doc: Document;
	if (typeof input === 'string') {
		const parseHtml = optionsRecord?.parseHtml;
		if (parseHtml === undefined) {
			return failure('READ_INPUT_INVALID', 'a browser parser is required for string input', [
				{ code: 'parse-html-required', path: '/options/parseHtml', message: 'pass a browser parser for string input' },
			]);
		}
		try {
			doc = parseHtml(input, optionsRecord?.url);
		} catch {
			return Object.freeze({ status: 'failure' as const, ...createReadFailedFailure() });
		}
	} else if (isDocumentLike(input)) {
		doc = input;
	} else {
		return failure('READ_INPUT_INVALID', 'read input must be an HTML string or a Document', [
			{ code: 'input-not-string-or-document', path: '/input', message: 'read input must be an HTML string or a Document' },
		]);
	}

	// RFC-6201 Story D: extraction goes through the canonical application
	// boundary (`extractCanonicalAsync`); the legacy `Defuddle` facade and
	// its legacy response type are no longer part of this module's dependency
	// graph. Extraction and profile validation are engine contracts:
	// unexpected invariant/dependency errors intentionally propagate.
	const extraction = createApplicationExtraction({
		document: doc,
		url: optionsRecord?.url,
		options: {
			url: optionsRecord?.url,
			useAsync: optionsRecord?.useAsync,
			debug: optionsRecord?.diagnostics === true,
		},
	});
	const canonical = await extraction.extractCanonicalAsync();
	if (canonical.status === 'failure') {
		// Canonical failures map onto the existing READ_FAILED semantics; no
		// canonical message payload crosses the public boundary.
		return Object.freeze({ status: 'failure' as const, ...createReadFailedFailure() });
	}
	const built = buildValidatedContentProfile(doc, canonical.contentHtml, {
		title: canonical.metadata.title,
		description: canonical.metadata.description,
		author: canonical.metadata.author,
		published: canonical.metadata.published,
		site: canonical.metadata.site,
	});
	if (built.status === 'failure') {
		return failure(
			'PROFILE_INVALID',
			'the extracted content failed profile validation',
			reRootProfileIssues(built.issues),
		);
	}
	return Object.freeze({
		status: 'success' as const,
		profile: built.profile,
		diagnostics:
			optionsRecord?.diagnostics === true
				? projectDiagnostics(canonical.diagnostics ?? [])
				: Object.freeze([]),
	});
}

function failure(
	code: Parameters<typeof createPublicApiFailure>[0],
	message: string,
	issues: readonly PublicApiIssueInput[],
): ReadResult {
	const payload = createPublicApiFailure(code, message, issues);
	return Object.freeze({ status: 'failure' as const, ...payload });
}
