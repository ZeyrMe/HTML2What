/**
 * RFC-3203 Story A — defined fallback facade.
 *
 * Exports the unknown block/inline fallback handler for the Profile
 * canonicalizer. See `defined-fallback.ts` for the fallback rules and
 * module constraints (DOM-free, closed sets, typed diagnostics).
 */

export {
	createDefinedFallback,
	type DefinedFallbackHandler,
	type DefinedFallbackIssue,
	type DefinedFallbackIssueCode,
	type DefinedFallbackOptions
} from './defined-fallback';
