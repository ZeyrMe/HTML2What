/**
 * RFC-2101 Story A — ReadInput contracts.
 *
 * Pure types and pure validation for a single `read()` call's input.
 *
 * Module constraints:
 * - DOM-free at runtime: no imports, no host globals beyond the WHATWG `URL`
 *   parser, no concrete linkedom/JSDOM/browser classes. It can be imported in
 *   any environment without a DOM implementation.
 * - No global or module-level mutable state; every function is pure.
 *
 * URL resolution priority (explicit input URL > document URL > options
 * fallback) and `ProcessingContext` construction belong to Story B.
 */

/**
 * Minimal host document capability required from callers.
 *
 * Structural on purpose: linkedom, JSDOM, happy-dom, and browser documents all
 * satisfy it without binding this module to any concrete DOM implementation.
 * `URL` is the document's own address, used as a URL resolution source.
 */
export interface DomDocumentInput {
	readonly URL: string;
}

/** Input for one `read()` call. At least one content source is required. */
export interface ReadInput {
	/** Host-provided document (optional; validated for presence only here). */
	readonly document?: DomDocumentInput;
	/** Raw HTML source. Whitespace-only strings are rejected. */
	readonly html?: string;
	/** Explicit canonical page URL, used as the highest-priority URL source. */
	readonly url?: string;
}

/**
 * Options snapshot applied when creating a processing context. Story B merges
 * these with defaults and freezes the result; later pipeline stages only read.
 */
export interface ReadOptions {
	/**
	 * Caller-provided fallback URL, used only when neither the explicit
	 * `ReadInput.url` nor the document URL is available.
	 */
	readonly fallbackUrl?: string;
}

/** Default option values. Frozen; never mutate or derive state from it. */
export const DEFAULT_READ_OPTIONS: Readonly<ReadOptions> = Object.freeze({});

/** Closed set of stable, machine-readable input validation error codes. */
export type InputErrorCode = 'missing-content' | 'empty-html' | 'invalid-url';

/** Input slot an `InputError` refers to; `'content'` when no single slot applies. */
export type InputField = 'document' | 'html' | 'url' | 'content';

/** Structured, stable validation error. Never throw raw errors for bad input. */
export interface InputError {
	readonly code: InputErrorCode;
	readonly field: InputField;
	readonly message: string;
}

/** Discriminated validation result; check `ok` before reading `error`. */
export type ReadInputValidation =
	| { readonly ok: true }
	| { readonly ok: false; readonly error: InputError };

/**
 * Closed set of URL provenance values recorded alongside the effective URL:
 * - `'explicit'`: taken from `ReadInput.url`
 * - `'document'`: taken from the input document's own URL
 * - `'fallback'`: taken from `ReadOptions.fallbackUrl`
 * - `'none'`: no URL was resolvable
 */
export type UrlSource = 'explicit' | 'document' | 'fallback' | 'none';

/**
 * Normalize caller input into an immutable `ReadInput`.
 *
 * Copies only the declared fields (dropping stray properties) and freezes the
 * result, so the created input cannot be mutated afterwards. Performs no
 * validation; use {@link validateReadInput} for that.
 */
export function createReadInput(input: ReadInput): ReadInput {
	return Object.freeze({
		document: input.document,
		html: input.html,
		url: input.url
	});
}

/**
 * Validate a `ReadInput` purely and without throwing.
 *
 * Rules, in deterministic order:
 * 1. At least one content source (`document` or `html`) must be present
 *    (non-null); otherwise `missing-content`.
 * 2. If `html` is present, it must contain non-whitespace content;
 *    otherwise `empty-html`. A blank `html` is rejected even when a `document`
 *    is also present, so callers learn about the unusable field.
 * 3. If `url` is present, it must parse as an absolute URL;
 *    otherwise `invalid-url`.
 *
 * `null` values are treated as absent, matching defensive runtime handling of
 * untyped callers.
 */
export function validateReadInput(input: ReadInput): ReadInputValidation {
	const hasDocument = typeof input.document === 'object' && input.document !== null;
	const html = input.html;
	const hasHtml = typeof html === 'string';

	if (!hasDocument && !hasHtml) {
		return invalid('missing-content', 'content', 'read input requires at least one content source: document or html');
	}

	if (hasHtml && html.trim() === '') {
		return invalid('empty-html', 'html', 'read input html must be a non-empty, non-whitespace string');
	}

	const url = input.url;
	if (typeof url === 'string' && !isValidAbsoluteUrl(url)) {
		return invalid('invalid-url', 'url', 'read input url must be an absolute URL');
	}

	return { ok: true };
}

/** Stable accessor for the error code; avoids reaching into error internals. */
export function getInputErrorCode(error: InputError): InputErrorCode {
	return error.code;
}

/**
 * Construct a frozen, structured `InputError`. Single construction path so
 * shape and immutability policy stay centralized.
 */
export function createInputError(code: InputErrorCode, field: InputField, message: string): InputError {
	return Object.freeze({ code, field, message });
}

/**
 * Closed-set round trip for URL sources. The exhaustive switch (no default
 * branch) makes adding a `UrlSource` member a compile error until this
 * function handles it explicitly.
 */
export function getInputUrlSource(source: UrlSource): UrlSource {
	switch (source) {
		case 'explicit':
		case 'document':
		case 'fallback':
		case 'none':
			return source;
	}
}

function invalid(code: InputErrorCode, field: InputField, message: string): ReadInputValidation {
	return { ok: false, error: createInputError(code, field, message) };
}

/** WHATWG `URL` is available in every supported host (Node, browsers, workers). */
export function isValidAbsoluteUrl(value: string): boolean {
	try {
		new URL(value);
		return true;
	} catch {
		return false;
	}
}
