import { Defuddle as DefuddleClass } from './defuddle';
import type { DefuddleOptions, DefuddleResponse } from './types';
import { renderMarkdownThroughProfile } from './stages/normalize/markdown-export-bridge';

/**
 * Parse HTML content from a Document, HTML string, or JSDOM instance.
 * Accepts any DOM Document implementation (linkedom, JSDOM, happy-dom, etc.).
 *
 * RFC-2101 Story C: the effective URL (explicit url > document URL > none)
 * is resolved by the ProcessingContext created in the Defuddle constructor —
 * the single context-creation entry. This wrapper no longer computes it.
 * @param input Document instance, HTML string, or JSDOM-like object with window.document
 * @param url URL of the page being parsed
 * @param options Optional parsing options
 * @returns Promise with parsed content and metadata
 */
export async function Defuddle(
	input: Document | string | { window: { document: Document; location: { href: string } } },
	url?: string,
	options?: DefuddleOptions
): Promise<DefuddleResponse> {
	let doc: Document;
	// Truthy string only; an empty URL means "unspecified" for the context.
	let explicitUrl = typeof url === 'string' && url !== '' ? url : undefined;

	if (typeof input === 'string') {
		// @deprecated Pass a Document instead of an HTML string.
		// String input will be removed in the next major version.
		const { parseLinkedomHTML } = await import('./utils/linkedom-compat');
		doc = parseLinkedomHTML(input, url);
	} else if (typeof input === 'object' && input !== null && 'window' in input && input.window?.document) {
		// @deprecated Pass doc.window.document directly instead of a JSDOM instance.
		// JSDOM instance input will be removed in the next major version.
		doc = input.window.document;
		const locationHref = input.window.location?.href;
		if (explicitUrl === undefined && typeof locationHref === 'string' && locationHref !== '') {
			explicitUrl = locationHref;
		}
	} else {
		doc = input as Document;
	}

	// The constructor creates the ProcessingContext (single entry) and merges
	// default options; `url: undefined` mirrors the legacy precedence where a
	// missing url falls back to the document URL instead of options.url.
	const defuddle = new DefuddleClass(doc, { ...options, url: explicitUrl });
	const result = await defuddle.parseAsync();

	// RFC-5102 Story C: markdown conversion now crosses the Profile
	// boundary — the normalized HTML is canonicalized into a validated
	// profile and exported through the built-in registry's legacy-markdown
	// renderer. Response fields and non-throwing error policy are unchanged:
	// `markdown` replaces `content`, `separateMarkdown` populates
	// `contentMarkdown`.
	const effectiveOptions = options ?? {};
	if (effectiveOptions.markdown || effectiveOptions.separateMarkdown) {
		const markdown = renderMarkdownThroughProfile(doc, result.content, {
			title: result.title,
			description: result.description,
			author: result.author,
			published: result.published,
			site: result.site
		});
		if (effectiveOptions.markdown) {
			result.content = markdown;
		} else {
			result.contentMarkdown = markdown;
		}
	}

	return result;
}

export { DefuddleClass, DefuddleOptions, DefuddleResponse };

// RFC-5301: stable public API surface (read / exportDocument) as named
// exports on the Node entry. The legacy Defuddle API above is unchanged.
// RFC-5302: these are const re-exports, not `export { x } from` re-exports,
// so the CommonJS build emits plain `exports.read = ...` assignments that
// Node's cjs-module-lexer can detect for named `import('defuddle')` access.
import { read as nodeReadImpl } from './public/node';
import { exportDocument as exportDocumentImpl } from './public/export-document';
import { loadRulePackage as loadRulePackageImpl } from './rules/loader/load-rule-package';

export const read = nodeReadImpl;
export const exportDocument = exportDocumentImpl;
export const loadRulePackage = loadRulePackageImpl;
export type {
	ReadOptions,
	ReadResult,
	ExportDocumentOptions,
	ExportDocumentResult,
	PublicApiError,
	PublicApiErrorCode,
	PublicApiIssue,
	LoadRulePackageResult,
	LoadedRulePackage,
	RulePackageLoadError,
	RulePackageLoadReason,
	RulePackageLoaderInput
} from './public';
