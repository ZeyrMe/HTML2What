/**
 * RFC-6201 Story B: SourceFallbackPolicy — the explicit, DOM-free contract
 * for the retained source-level fallback sequencing.
 *
 * The historical async-first / zero-word-async-fallback gates used to live
 * inline in the application use case (`extractCanonicalAsync`, historically
 * the tail of `Defuddle.parse()`), reading the legacy `useAsync` switch
 * directly off the session options. RFC-6201 §2.1 requires such legacy
 * switches to be either retired or redefined in a Source policy; this module
 * is that redefinition. Pure data + pure evaluators only — no DOM, no
 * session, no runner knowledge.
 *
 * Consumers:
 * - `src/application/extract.ts` resolves the policy once per request from
 *   the session options;
 * - `src/application/canonical-async-extraction.ts` evaluates the ordering
 *   through the pure evaluators below instead of inlining the gates.
 *
 * Semantics frozen from the historical inline body:
 * - async sources are enabled unless explicitly disabled
 *   (`useAsync === false`; `undefined`/`true` keep the async path);
 * - the preferred async source extractor runs before the synchronous chain
 *   exactly when async sources are enabled;
 * - a synchronous result with zero words triggers the generic async
 *   extractor fallback exactly when async sources are enabled.
 */

/** Whether the async source path is enabled for this request. */
export type AsyncSourceMode = 'enabled' | 'disabled';

/**
 * Frozen source fallback policy. Any change to the gate constants requires
 * an RFC-6201 review, mirroring the AttemptPolicy freeze.
 */
export interface SourceFallbackPolicy {
	/** Whether async source extraction may run at all. */
	readonly asyncSourceMode: AsyncSourceMode;
	/**
	 * Synchronous word count at or below which the zero-word async fallback
	 * is attempted (historically `wordCount === 0`).
	 */
	readonly syncZeroWordMax: number;
}

/**
 * Default policy resolved from the legacy `useAsync` switch. `undefined`
 * (unset) and `true` keep async sources enabled; only an explicit `false`
 * disables them.
 */
export function resolveSourceFallbackPolicy(source: {
	readonly useAsync?: boolean;
}): SourceFallbackPolicy {
	return Object.freeze({
		asyncSourceMode: source.useAsync === false ? 'disabled' : 'enabled',
		syncZeroWordMax: 0
	});
}

/** Should the preferred async source extractor run before the sync chain? */
export function shouldRunPreferredAsyncSource(policy: SourceFallbackPolicy): boolean {
	return policy.asyncSourceMode === 'enabled';
}

/**
 * Should the generic async extractor fallback run after the synchronous
 * chain produced `wordCount` words? Frozen acceptance: exactly at the
 * zero-word threshold, and only while async sources are enabled.
 */
export function shouldAttemptZeroWordAsyncFallback(
	policy: SourceFallbackPolicy,
	syncOutcome: { readonly wordCount: number }
): boolean {
	return (
		policy.asyncSourceMode === 'enabled' &&
		syncOutcome.wordCount === policy.syncZeroWordMax
	);
}
