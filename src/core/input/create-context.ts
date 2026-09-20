/**
 * RFC-2101 Story B — ProcessingContext factory.
 *
 * Creates the one context owned by a single `read()` call:
 * - merges and freezes options on entry (later stages only read them);
 * - resolves the effective URL strictly by priority: explicit `ReadInput.url`
 *   > input document URL > `ReadOptions.fallbackUrl`, recording the provenance;
 * - initializes per-call diagnostics and timings accumulators.
 *
 * Module constraints (same as `contracts.ts`):
 * - No global or module-level mutable state; every call gets fresh objects,
 *   so concurrent calls cannot leak diagnostics, timings, options, or input.
 * - Never reads host globals (`window`, `document`); the document URL is read
 *   from the injected input document only.
 * - Does not clone or mutate the DOM yet (deferred to RFC-2102).
 */

import {
	createInputError,
	createReadInput,
	isValidAbsoluteUrl,
	validateReadInput,
	type InputError,
	type ReadInput,
	type ReadOptions,
	type UrlSource
} from './contracts';

/** A single diagnostic entry accumulated during one read. */
export interface Diagnostic {
	readonly code: string;
	readonly message: string;
}

/** A single stage timing entry accumulated during one read. */
export interface StageTiming {
	readonly stage: string;
	readonly durationMs: number;
}

/** The effective URL plus the closed-set provenance recorded in the context. */
export interface SourceInfo {
	/** Absolute URL, or `undefined` when `urlSource` is `'none'`. */
	readonly url: string | undefined;
	readonly urlSource: UrlSource;
}

/**
 * State owned by exactly one `read()` call.
 *
 * `input`, `options`, and `source` are frozen; `diagnostics` and `timings`
 * are the only mutable parts and may only be appended to, never reset, by
 * pipeline stages. The working document is added by RFC-2102, not here.
 */
export interface ProcessingContext {
	readonly input: ReadInput;
	readonly options: ReadOptions;
	readonly source: SourceInfo;
	readonly diagnostics: Diagnostic[];
	readonly timings: StageTiming[];
}

/** Discriminated factory result; check `ok` before reading `context`/`error`. */
export type ProcessingContextResult =
	| { readonly ok: true; readonly context: ProcessingContext }
	| { readonly ok: false; readonly error: InputError };

/**
 * Create the processing context for one read.
 *
 * Validation order is deterministic:
 * 1. `validateReadInput` (content presence, html content, explicit URL).
 * 2. A non-empty input document URL must be an absolute URL, because it
 *    participates in effective-URL selection.
 * 3. `options.fallbackUrl`, when present, must be an absolute URL.
 *
 * Invalid input or options produce a structured `InputError` (`ok: false`);
 * the factory never throws for bad input and never touches global state.
 */
export function createProcessingContext(
	input: ReadInput,
	options?: ReadOptions
): ProcessingContextResult {
	const inputValidation = validateReadInput(input);
	if (!inputValidation.ok) {
		return { ok: false, error: inputValidation.error };
	}

	const documentUrl = input.document?.URL;
	if (typeof documentUrl === 'string' && documentUrl !== '' && !isValidAbsoluteUrl(documentUrl)) {
		return {
			ok: false,
			error: createInputError('invalid-url', 'url', 'read input document URL must be an absolute URL')
		};
	}

	const fallbackUrl = options?.fallbackUrl;
	if (typeof fallbackUrl === 'string' && !isValidAbsoluteUrl(fallbackUrl)) {
		return {
			ok: false,
			error: createInputError('invalid-url', 'url', 'read options fallbackUrl must be an absolute URL')
		};
	}

	const context: ProcessingContext = {
		input: createReadInput(input),
		options: mergeReadOptions(fallbackUrl),
		source: resolveSourceInfo(input, fallbackUrl),
		diagnostics: [],
		timings: []
	};

	return { ok: true, context: Object.freeze(context) };
}

/** Copy only declared fields onto defaults and freeze; caller objects are never retained. */
function mergeReadOptions(fallbackUrl: string | undefined): ReadOptions {
	return Object.freeze(typeof fallbackUrl === 'string' ? { fallbackUrl } : {});
}

/**
 * Resolve the effective URL by strict priority:
 * `'explicit'` (ReadInput.url) > `'document'` (input document URL) >
 * `'fallback'` (ReadOptions.fallbackUrl) > `'none'`.
 *
 * All candidate URLs are validated as absolute URLs before resolution; an
 * empty (or absent) document URL counts as absent. A blank document URL
 * never displaces the fallback, and `'none'` keeps `url` as `undefined`.
 */
function resolveSourceInfo(input: ReadInput, fallbackUrl: string | undefined): SourceInfo {
	if (typeof input.url === 'string') {
		const explicit: SourceInfo = { url: input.url, urlSource: 'explicit' };
		return Object.freeze(explicit);
	}

	const documentUrl = input.document?.URL;
	if (typeof documentUrl === 'string' && documentUrl !== '') {
		const fromDocument: SourceInfo = { url: documentUrl, urlSource: 'document' };
		return Object.freeze(fromDocument);
	}

	if (typeof fallbackUrl === 'string') {
		const fromFallback: SourceInfo = { url: fallbackUrl, urlSource: 'fallback' };
		return Object.freeze(fromFallback);
	}

	const none: SourceInfo = { url: undefined, urlSource: 'none' };
	return Object.freeze(none);
}
