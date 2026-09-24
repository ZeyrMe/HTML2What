import { INLINE_ELEMENTS } from '../../constants';
import { isSVGElement, logDebug } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage custom-element cleanup.
 *
 * `replaceCustomElements` migrated verbatim from `src/standardize.ts` as
 * part of the normalize-stage boundary move. Behavior and DOM operations
 * are unchanged; this module owns the pass that replaces custom elements
 * (hyphenated tag names) with divs so they participate in block-level
 * flattening instead of being treated as inline. Elements are collected
 * then processed in reverse document order. The module-level `_debug`
 * flag was replaced by an explicit `debug` parameter at the move; the
 * algorithm itself is unchanged in this move; replacing it is left for
 * later RFC-6201 work.
 */
export function replaceCustomElements(element: Element, doc: Document, debug: boolean = false): void {
	const customElements = Array.from(element.querySelectorAll('*')).filter(
		el => el.tagName.includes('-')
			&& !INLINE_ELEMENTS.has(el.tagName.toLowerCase())
			&& !isSVGElement(el)
	).reverse();

	let replacedCount = 0;
	for (const el of customElements) {
		if (!el.parentNode) continue;
		const div = doc.createElement('div');
		while (el.firstChild) {
			div.appendChild(el.firstChild);
		}
		el.replaceWith(div);
		replacedCount++;
	}
	logDebug(debug, 'Replaced custom elements with divs:', replacedCount);
}
