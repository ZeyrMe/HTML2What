/**
 * RFC-4405 Story C — production wiring for the callout family switch.
 *
 * Runs the unified `callout.recover` handler over the working content
 * subtree through the shared RFC-4201 `StandardDomAdapter` (the same
 * adapter the math/code/media recover passes use — no concrete
 * linkedom/JSDOM import, no host globals, no exporter dependency). This
 * replaces the legacy `standardizeCallouts` pass that used to run in
 * `Defuddle.parse()` before hidden/class removals.
 *
 * Ordering contract (mirrors the handler's documented requirement): callout
 * recovery runs in the `recover` stage, *before* hidden-element removal and
 * before class-based removals strip `.alert`/`.admonition`-style classes —
 * that is when the Story C evidence (source class, title element, fold
 * state) is still observable, and collapsed Obsidian content has not been
 * deleted by the hidden filter yet.
 *
 * Fail-closed: the handler is total and never throws; unrecoverable
 * candidates keep the original subtree and report a closed-set diagnostic.
 * Converted elements are protected (`verbatim`) so the filter stage never
 * deletes recovered callout content.
 *
 * The footnote family (Story B `footnote.recover` handler) runs as its own
 * independent candidate pass in the same recover family (`footnotes.ts`);
 * the two implementations never import each other.
 */

import type { HandlerContext } from '../../handlers/contracts';
import { calloutRecoverHandler } from '../../handlers/callouts/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';

/** Result of one callout recovery pass over the working subtree. */
export interface CalloutRecoveryStats {
	/** Candidates the handler reported as applied (standardized or fold-normalized). */
	readonly processedCount: number;
}

/**
 * Run the Story C callout recovery pass over `root`:
 *
 * 1. walk the subtree in document order and hand every element that
 *    `applies` to the unified `callout.recover` handler;
 * 2. skip elements that earlier candidate runs already detached and skip
 *    `template`/`pre`/`code` subtrees the handler never owns.
 *
 * Mutations happen in place on the working clone; nothing is returned
 * except counters for profiling/debug.
 */
export function recoverCalloutFamily(root: Element, doc: Document): CalloutRecoveryStats {
	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

	// `querySelectorAll('*')` excludes the root itself, so seed the walk
	// with the root: a working-content root that is itself a callout
	// candidate (e.g. a sole GitHub alert selected as content) must be
	// handed to the handler too.
	const candidates: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover callouts inside protected verbatim containers.
		if (candidate.closest('template, pre, code') !== null) continue;

		const view = adapter.view(candidate);
		if (!calloutRecoverHandler.applies(view, context)) continue;

		const result = calloutRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	return { processedCount };
}
