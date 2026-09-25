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
 *
 * RFC-6201 incremental batch: the arXiv LaTeXML `ltx_note_outer` removal
 * and `ltx_ref` link unwrap moved verbatim from the normalize stage
 * (`src/stages/normalize/elements.ts`) into this footnote-family pass, as
 * the private helper `recoverLatexmlFootnoteMarks` below. Both cleanup
 * rules are footnote/cross-reference marks on arXiv LaTeXML output, so
 * they belong to the footnote family boundary. Behavior is unchanged:
 * `span.ltx_note_outer` is removed, `a.ltx_ref` is replaced by its full
 * textContent only when it contains a `span.ltx_ref_tag` (or
 * `span.ltx_text.ltx_ref_tag`), other `ltx_ref` links are preserved. Both
 * rules are naturally idempotent (nothing left to match after one pass).
 */

import type { HandlerContext } from '../../handlers/contracts';
import { footnoteRecoverHandler } from '../../handlers/footnotes/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';
import { FOOTNOTE_SECTION_RE } from '../normalize/footnotes';
import { getClassName } from '../../utils/dom';

/** Result of one footnote recovery pass over the working subtree. */
export interface FootnoteRecoveryStats {
	/** Whether the single root-wide handler run reported a change. */
	readonly processedCount: number;
}

/**
 * RFC-6201 batch — arXiv LaTeXML footnote/cross-reference mark cleanup,
 * migrated verbatim from the normalize stage (`standardizeElements`):
 *
 * - Remove hidden `span.ltx_note_outer` spans (CSS display:none on
 *   arxiv.org); they contain duplicated footnote marks and
 *   "footnotemark:" text.
 * - Unwrap `a.ltx_ref` links that contain a `span.ltx_ref_tag` (or
 *   `span.ltx_text.ltx_ref_tag`) so cross-reference numbers survive:
 *   the tag spans get stripped to bare spans during attribute stripping,
 *   but their parent links would be removed by the exact selector
 *   `a[href^="#"][class*="ref" i]`. Fix by replacing the link with its
 *   full textContent. Links without a ref tag are preserved.
 *
 * Returns the number of LaTeXML marks removed/unwrapped. Naturally
 * idempotent: after one pass no matching elements remain.
 */
function recoverLatexmlFootnoteMarks(root: Element, doc: Document): number {
	let processedCount = 0;

	const noteOuters = collectDescendantElements(
		root,
		el => el.localName === 'span' && hasClassToken(el, 'ltx_note_outer'),
	);
	noteOuters.forEach(outer => {
		outer.remove();
		processedCount++;
	});

	const refLinks = collectDescendantElements(
		root,
		el => el.localName === 'a' && hasClassToken(el, 'ltx_ref'),
	);
	refLinks.forEach(link => {
		const refTag = findDescendantElement(
			link,
			el =>
				el.localName === 'span' && hasClassToken(el, 'ltx_ref_tag'),
		);
		if (refTag) {
			// Replace the link with just the text content
			const text = doc.createTextNode(link.textContent || '');
			link.replaceWith(text);
			processedCount++;
		}
	});

	return processedCount;
}

/**
 * RFC-6201 Story C — local `childNodes` recursion helpers.
 *
 * The recover family must not rely on root-wide `querySelectorAll`
 * scans for per-candidate collection; these private walkers collect or
 * match descendant elements via `childNodes` recursion only, in document
 * (pre-)order. They work identically on detached roots.
 */
function collectDescendantElements(
	node: Node,
	matches: (el: Element) => boolean,
	out: Element[] = [],
): Element[] {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (matches(el)) out.push(el);
			collectDescendantElements(el, matches, out);
		}
	}
	return out;
}

function findDescendantElement(node: Node, matches: (el: Element) => boolean): Element | null {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (matches(el)) return el;
			const found = findDescendantElement(el, matches);
			if (found) return found;
		}
	}
	return null;
}

function hasClassToken(el: Element, token: string): boolean {
	return el.classList.contains(token);
}

/**
 * RFC-6201 Story C — module-private, self-inclusive template containment
 * check via `parentElement` ancestor walk (case-insensitive HTML tag name).
 * Replaces the `root.closest('template')` dependency; semantically
 * equivalent: returns true when `root` itself is a `<template>` or any
 * ancestor element is.
 */
function isSelfOrAncestorTemplate(root: Element): boolean {
	let current: Element | null = root;
	while (current !== null) {
		if (current.tagName.toLowerCase() === 'template') return true;
		current = current.parentElement;
	}
	return false;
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
	if (isSelfOrAncestorTemplate(root)) {
		return { processedCount: 0 };
	}

	const view = adapter.view(root);
	const result = footnoteRecoverHandler.run(view, context);

	// RFC-6201 batch: LaTeXML footnote/cross-reference mark cleanup runs in
	// the same footnote-family pass (see recoverLatexmlFootnoteMarks).
	const latexmlMarks = recoverLatexmlFootnoteMarks(root, doc);

	return { processedCount: latexmlMarks + (result.changed ? 1 : 0) };
}

/**
 * RFC-6201 batch — external footnote-section adoption, migrated verbatim
 * from the extraction session's `adoptExternalFootnotes` host helper.
 *
 * Moves footnote sections that live outside the main content element into
 * it. Candidates are `div`/`section`/`aside` elements whose class or id
 * matches /footnote/i, that are neither inside `mainContent` nor contain
 * it, and whose first heading matches `FOOTNOTE_SECTION_RE`
 * (e.g. "Footnotes", "Notes", "References"). The candidate is appended to
 * the end of `mainContent`.
 *
 * Explicit root injection (`Document | Element`): no session, host, or
 * global document dependency. Fail-closed: a `Document` root without a
 * body, a root that is the main content itself, or a root from a different
 * document than `mainContent` declines without touching the DOM. Naturally
 * idempotent: adopted sections end up inside `mainContent` and are skipped
 * on subsequent passes.
 */
export function adoptExternalFootnotes(mainContent: Element, root: Document | Element): boolean {
	if (!root || !mainContent) return false;

	const body = root.nodeType === 9 ? (root as Document).body : root;
	if (!body || mainContent === body) return false;

	if (body.ownerDocument !== mainContent.ownerDocument) return false;

	let adopted = false;
	const candidates = collectDescendantElements(
		body,
		el => el.localName === 'div' || el.localName === 'section' || el.localName === 'aside',
	);
	candidates.forEach(el => {
		const className = getClassName(el);
		const id = el.id || '';
		if (!/footnote/i.test(className) && !/footnote/i.test(id)) return;

		if (mainContent.contains(el) || el.contains(mainContent)) return;

		const heading = findDescendantElement(
			el,
			h =>
				h.localName === 'h1' ||
				h.localName === 'h2' ||
				h.localName === 'h3' ||
				h.localName === 'h4' ||
				h.localName === 'h5' ||
				h.localName === 'h6',
		);
		if (!heading || !FOOTNOTE_SECTION_RE.test(heading.textContent?.trim() || '')) return;

		mainContent.appendChild(el);
		adopted = true;
	});

	return adopted;
}
