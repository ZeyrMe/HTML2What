/**
 * RFC-4402 Story C — production wiring for the math family switch.
 *
 * Runs the unified `math.recover` handler (Story B) over the working content
 * subtree through an RFC-4201 `DomAdapter` implemented on top of the standard
 * DOM `Document` interface — no concrete linkedom/JSDOM import, no host
 * globals, no exporter dependency. This replaces the legacy math branches
 * that used to live in `standardizeElements` (`mathRules`, the LaTeX image
 * conversion and the LaTeXML equation-table rewrite).
 *
 * Ordering contract (mirrors the handler's documented requirement): math
 * recovery runs in the `recover` stage, *before* hidden-element removal, so
 * hidden semantic copies (`.katex-mathml`, `mjx-assistive-mml`,
 * `.MJX_Assistive_MathML`) are read while they still exist. Raw `$...$` /
 * `$$...$$` delimiter wrapping still feeds the handler: it runs first here
 * because the handler — not `standardizeElements` — now owns the resulting
 * `<math data-latex>` elements.
 *
 * Fail-closed: any adapter-level rejection aborts the whole recovery pass
 * with the original subtree untouched (mutations already applied by earlier
 * candidate runs stay; the handler itself is total and never throws). The
 * handler's audit records (diagnostics/provenance) are consumed by the
 * Profile/diagnostics stages, not by the legacy DOM pipeline.
 */

import { wrapRawLatexDelimiters } from '../../elements/math.base';
import type { HandlerContext } from '../../handlers/contracts';
import { mathRecoverHandler } from '../../handlers/math/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';

// ---------------------------------------------------------------------------
// Recovery pass
// ---------------------------------------------------------------------------

/** Result of one math recovery pass over the working subtree. */
export interface MathRecoveryStats {
	/** Candidates the handler reported as applied or fallback-marked. */
	readonly processedCount: number;
}

/**
 * Run the Story C math recovery pass over `root`:
 *
 * 1. wrap raw `$...$` / `$$...$$` / `\[...\]` / `\(...\)` delimiters in
 *    `<math data-latex>` elements (unchanged legacy helper, moved here from
 *    `standardizeElements` so the handler owns the whole math family);
 * 2. walk the subtree in document order and hand every element that
 *    `applies` to the unified `math.recover` handler;
 * 3. skip elements that earlier candidate runs already detached, and skip
 *    `pre`/`code`/`script`-container subtrees the handler never owns.
 *
 * Mutations happen in place on the working clone; nothing is returned except
 * counters for profiling/debug.
 */
export function recoverMathFamily(root: Element, doc: Document): MathRecoveryStats {
	// Wrap raw delimiters first: the resulting <math data-latex> elements are
	// ordinary candidates for the handler below.
	wrapRawLatexDelimiters(root, doc);

	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

	// `querySelectorAll('*')` excludes the root itself, so seed the walk with
	// the root: a working-content root that is itself a math/img candidate
	// (e.g. a content element that *is* the sole formula container) must be
	// handed to the handler too.
	const candidates: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover math inside protected verbatim containers.
		if (candidate.closest('pre, code, template')) continue;

		const view = adapter.view(candidate);
		if (!mathRecoverHandler.applies(view, context)) continue;

		const result = mathRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	return { processedCount };
}
