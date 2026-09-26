/**
 * RFC-4402 Story C — production wiring for the math family switch.
 *
 * Runs the unified `math.recover` handler (Story B) over the working content
 * subtree through an RFC-4201 `DomAdapter` implemented on top of the standard
 * DOM `Document` interface — no concrete linkedom/JSDOM import, no host
 * globals, no exporter dependency. This replaces the legacy math branches
 * that used to live in the element-standardization dispatch (`normalizeElements`) (`mathRules`, the LaTeX image
 * conversion and the LaTeXML equation-table rewrite, the latter migrated
 * here as the RFC-6201 equation-table collapse step).
 *
 * Ordering contract (mirrors the handler's documented requirement): math
 * recovery runs in the `recover` stage, *before* hidden-element removal, so
 * hidden semantic copies (`.katex-mathml`, `mjx-assistive-mml`,
 * `.MJX_Assistive_MathML`) are read while they still exist. Raw `$...$` /
 * `$$...$$` delimiter wrapping still feeds the handler: it runs first here
 * because the handler — not the element-standardization dispatch (`normalizeElements`) — now owns the resulting
 * `<math data-latex>` elements.
 *
 * Fail-closed: any adapter-level rejection aborts the whole recovery pass
 * with the original subtree untouched (mutations already applied by earlier
 * candidate runs stay; the handler itself is total and never throws). The
 * handler's audit records (diagnostics/provenance) are consumed by the
 * Profile/diagnostics stages, not by the legacy DOM pipeline.
 */

import type { HandlerContext } from '../../handlers/contracts';
import { mathRecoverHandler } from '../../handlers/math/recover-handler';
import { wrapRawLatexDelimiters } from './raw-latex';
import { StandardDomAdapter } from './standard-dom-adapter';

/**
 * Document-order snapshot of every descendant element of `root` (root
 * itself excluded), collected by local `childNodes` recursion instead of
 * a whole-tree `querySelectorAll('*')` scan. Order matches
 * `querySelectorAll` (pre-order, depth-first).
 */
function descendantElements(root: Element): Element[] {
	const out: Element[] = [];
	const visit = (parent: Element): void => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType === 1 /* ELEMENT_NODE */) {
				const el = child as Element;
				out.push(el);
				visit(el);
			}
		}
	};
	visit(root);
	return out;
}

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
 *    the element-standardization dispatch (`normalizeElements`) so the handler owns the whole math family);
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

	// `querySelectorAll('*')` semantics kept without the whole-tree selector
	// scan: a local childNodes recursion collects descendants in document
	// order, root excluded, then the root is seeded first — a working-content
	// root that is itself a math/img candidate (e.g. a content element that
	// *is* the sole formula container) must be handed to the handler too.
	const candidates: Element[] = [root, ...descendantElements(root)];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover math inside protected verbatim containers. Local
		// self-inclusive stand-in for `candidate.closest('pre, code, template')`:
		// check the candidate itself, then each ancestor up to the tree root.
		if (inPreCodeTemplate(candidate)) continue;

		const view = adapter.view(candidate);
		if (!mathRecoverHandler.applies(view, context)) continue;

		const result = mathRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	// RFC-6201: arXiv LaTeXML equation tables collapse to their recovered math
	// payloads (migrated from the element-standardization dispatch, `normalizeElements`). The engine-specific
	// evidence reading is owned by the `math.recover` handler above (it rebuilt
	// each <math> into a data-defuddle-math marker); what remains is the
	// structural collapse of the equation-group table wrapper.
	processedCount += collapseLatexmlEquationTables(root, doc);

	return { processedCount };
}

function inPreCodeTemplate(candidate: Element): boolean {
	for (let el: Element | null = candidate; el; el = el.parentElement) {
		const tag = el.tagName;
		if (tag === 'PRE' || tag === 'CODE' || tag === 'TEMPLATE') return true;
	}
	return false;
}

/**
 * Collapse `table.ltx_equation` / `table.ltx_eqn_table` /
 * `table.ltx_equationgroup` wrappers to their recovered math markers.
 *
 * A table is collapsed only when it contains at least one
 * `[data-defuddle-math="recovered"]` marker; marker-less tables are left in
 * place. Each extracted marker is marked `data-defuddle-math-display="block"`
 * (equation-group tables are display equations by construction; the reader
 * could not see that from the inner `<math>` alone) and the table is replaced
 * by a fragment holding just the markers.
 *
 * Idempotent: after a collapse the table (and everything but the markers) is
 * gone, so a second pass finds nothing to do.
 */
function collapseLatexmlEquationTables(root: Element, doc: Document): number {
	let collapsed = 0;
	const equationTables = descendantElements(root).filter(el =>
		el.tagName === 'TABLE' &&
		(el.classList.contains('ltx_equation') ||
			el.classList.contains('ltx_eqn_table') ||
			el.classList.contains('ltx_equationgroup'))
	);
	for (const table of equationTables) {
		if (!table.parentNode) continue;
		const markers = descendantElements(table).filter(
			el => el.getAttribute('data-defuddle-math') === 'recovered'
		);
		if (markers.length === 0) continue;
		const fragment = doc.createDocumentFragment();
		for (const marker of markers) fragment.appendChild(marker);
		for (const marker of markers) marker.setAttribute('data-defuddle-math-display', 'block');
		table.replaceWith(fragment);
		collapsed++;
	}
	return collapsed;
}
