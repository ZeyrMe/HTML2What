import { INLINE_ELEMENTS } from '../../constants';
import { isSVGElement, logDebug } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage custom-element cleanup.
 *
 * `replaceCustomElements` migrated from `src/standardize.ts` as part of
 * the normalize-stage boundary move. The pass replaces custom elements
 * (hyphenated tag names) with attribute-less divs, transferring children,
 * so they participate in block-level flattening instead of being treated
 * as inline. The pass walks the tree depth-first via explicit
 * parent-local recursion, so nested custom elements are processed
 * innermost-first, matching the previous reverse-document-order behavior.
 * Only descendants of `element` are considered; the root itself is never
 * replaced. The module-level `_debug` flag was replaced by an explicit
 * `debug` parameter at the move. The local replacement algorithm has
 * since been rewritten as explicit parent-local recursion and is
 * complete here; no further replacement is pending for this pass.
 */
export function replaceCustomElements(element: Element, doc: Document, debug: boolean = false): void {
	let replacedCount = 0;
	const processChildren = (parent: Element): void => {
		for (const child of Array.from(parent.children)) {
			// Depth-first: process descendants before potentially replacing this
			// child, so nested custom elements are handled innermost-first.
			processChildren(child);
			if (
				child.tagName.includes('-')
				&& !INLINE_ELEMENTS.has(child.tagName.toLowerCase())
				&& !isSVGElement(child)
			) {
				const div = doc.createElement('div');
				while (child.firstChild) {
					div.appendChild(child.firstChild);
				}
				child.replaceWith(div);
				replacedCount++;
			}
		}
	};
	processChildren(element);
	logDebug(debug, 'Replaced custom elements with divs:', replacedCount);
}
