/**
 * RFC-2102 Story A — DOM clone contracts.
 *
 * Ownership transfer from a caller-owned, read-only input document to an
 * engine-owned working document. DOM-free: no imports, no host globals, no
 * concrete linkedom/JSDOM classes; DOM adapters implement the port.
 */

/** Minimal host document capability required by the clone port. */
export interface DomDocumentInput {
	readonly URL: string;
}

/**
 * Closed set of stable, machine-readable clone error codes.
 * - `'invalid-source'`: input is not a usable document (no document element
 *   or no deep-clone capability).
 * - `'clone-failed'`: cloning threw or produced an incomplete document.
 * - `'isolation-violation'`: clone shares nodes with the source document.
 * - `'url-mismatch'`: clone URL cannot be made equal to the source URL.
 */
export type CloneErrorCode = 'invalid-source' | 'clone-failed' | 'isolation-violation' | 'url-mismatch';

/** Structured, stable clone error. Never throw raw errors for clone failures. */
export interface CloneError {
	readonly code: CloneErrorCode;
	readonly message: string;
}

/** Discriminated clone result; check `ok` before reading `document`/`error`. */
export type DocumentCloneResult<TDocument extends DomDocumentInput = DomDocumentInput> =
	| { readonly ok: true; readonly document: TDocument }
	| { readonly ok: false; readonly error: CloneError };

/**
 * Clone port. Implementations must return a deep copy sharing no node with
 * `source`, preserve doctype, head metadata, template/noscript/script content
 * and the source URL, never execute scripts, and never mutate or fall back to
 * `source`; failures are reported as `ok: false` with a structured error.
 */
export interface CloneDocumentPort<TDocument extends DomDocumentInput = DomDocumentInput> {
	clone(source: TDocument): DocumentCloneResult<TDocument>;
}

/** Construct a frozen, structured `CloneError`. */
export function createCloneError(code: CloneErrorCode, message: string): CloneError {
	return Object.freeze({ code, message });
}

/** Stable accessor for the error code. */
export function getCloneErrorCode(error: CloneError): CloneErrorCode {
	return error.code;
}
