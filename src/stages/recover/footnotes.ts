/**
 * RFC-4405 Story C — production wiring for the footnote family recover pass.
 *
 * Runs the Story B `footnote.recover` handler over the working content
 * subtree as an *independent* candidate pass inside the recover family,
 * through the shared RFC-4201 `StandardDomAdapter` (no concrete
 * linkedom/JSDOM import, no host globals, no exporter dependency). It
 * never imports — and is never imported by — the callout family; the two
 * families only share the recover-stage slot.
 *
 * The pass runs *before* hidden-element removal (that is when hidden and
 * out-of-body footnote definitions are still observable) and *before* the
 * legacy `standardizeFootnotes` normalization, which keeps producing the
 * standardized footnote output unchanged. The handler only establishes
 * engine-internal marker attributes (`data-defuddle-footnote*`) and
 * diagnostics/provenance; it never moves definitions, so the legacy
 * standardization path neither double-runs nor changes existing output.
 *
 * Unlike the math/callout/code families — where each candidate is
 * self-contained — a footnote reference and its definition can live in
 * different branches of the content root (an in-body `sup` ref next to a
 * hidden or externally adopted `<ol class="footnotes">` section). The
 * handler therefore runs *exactly once* over the whole content root: one
 * root-wide scan sees both sides and establishes the relation, instead of
 * per-candidate local scans that can never see an external definition.
 * The handler's own `data-defuddle-footnote-scan` marker makes repeated
 * passes over the same root cheap no-ops.
 *
 * Fail-closed: the handler is total and never throws; reader failures keep
 * the original subtree and report `PIPELINE_RECOVER_FAILED`.
 */

import type { HandlerContext } from '../../handlers/contracts';
import { footnoteRecoverHandler } from '../../handlers/footnotes/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';

/** Result of one footnote recovery pass over the working subtree. */
export interface FootnoteRecoveryStats {
	/** Whether the single root-wide handler run reported a change. */
	readonly processedCount: number;
}

/**
 * Run the Story B footnote recovery pass over `root`: hand the whole
 * content root — exactly once — to the unified `footnote.recover` handler.
 * The handler scans its own subtree for references and definitions and
 * links them, so no per-candidate pre-walk is performed; its idempotency
 * guard (`data-defuddle-footnote-scan="done"` on the root) makes a second
 * pass over the same root a cheap skip. Mutations happen in place on the
 * working clone; nothing is returned except counters for profiling/debug.
 */
export function recoverFootnoteFamily(root: Element, doc: Document): FootnoteRecoveryStats {
	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

	// Never scan inside template subtrees.
	if (root.closest('template') !== null) {
		return { processedCount: 0 };
	}

	const view = adapter.view(root);
	const result = footnoteRecoverHandler.run(view, context);
	return { processedCount: result.changed ? 1 : 0 };
}
