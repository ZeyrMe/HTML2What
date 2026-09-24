import { ALLOWED_EMPTY_ELEMENTS } from '../../constants';
import { isElement, isTextNode, logDebug } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage comment cleanup.
 *
 * `removeHtmlComments` migrated verbatim from `src/standardize.ts` as part
 * of the normalize-stage boundary move. Behavior and DOM operations are
 * unchanged; this module owns the pass that strips HTML comment nodes using
 * a TreeWalker. The algorithm itself is unchanged in this move; replacing it
 * is left for later RFC-6201 work.
 */
export function removeHtmlComments(element: Element, debug: boolean = false): void {
	let removedCount = 0;
	const doc = element.ownerDocument;

	// Use TreeWalker to find comment nodes directly (O(n) instead of O(n*m))
	const walker = doc.createTreeWalker(element, 128 /* NodeFilter.SHOW_COMMENT */);
	const comments: Node[] = [];
	while (walker.nextNode()) {
		comments.push(walker.currentNode);
	}
	for (const node of comments) {
		node.parentNode?.removeChild(node);
		removedCount++;
	}

	logDebug(debug, 'Removed HTML comments:', removedCount);
}

/**
 * RFC-6201 Story C — normalize-stage divider cleanup.
 *
 * `removeOrphanedDividers` migrated verbatim from `src/standardize.ts` as
 * part of the normalize-stage boundary move. Behavior, ordering, and DOM
 * operations are unchanged; this module owns the pass that trims leading/
 * trailing `<hr>` elements and collapses consecutive `<hr>` elements. The
 * algorithm itself is unchanged in this move; replacing it is left for
 * later RFC-6201 work.
 */
export function removeOrphanedDividers(element: Element): void {
	// Remove leading <hr> elements (skipping whitespace text nodes)
	while (true) {
		let node = element.firstChild;
		while (node && isTextNode(node) && !(node.textContent || '').trim()) {
			node = node.nextSibling;
		}
		if (node && isElement(node) && (node as Element).tagName.toLowerCase() === 'hr') {
			(node as Element).remove();
		} else {
			break;
		}
	}

	// Remove trailing <hr> elements (skipping whitespace text nodes)
	while (true) {
		let node = element.lastChild;
		while (node && isTextNode(node) && !(node.textContent || '').trim()) {
			node = node.previousSibling;
		}
		if (node && isElement(node) && (node as Element).tagName.toLowerCase() === 'hr') {
			(node as Element).remove();
		} else {
			break;
		}
	}

	// Collapse consecutive <hr> elements (skipping whitespace text nodes between them)
	for (const hr of element.querySelectorAll('hr')) {
		if (!hr.parentNode) continue;
		let node: Node | null = hr.nextSibling;
		while (node) {
			if (isTextNode(node) && !(node.textContent || '').trim()) {
				node = node.nextSibling;
				continue;
			}
			if (isElement(node) && (node as Element).tagName === 'HR') {
				const next = node.nextSibling;
				(node as Element).remove();
				node = next;
				continue;
			}
			break;
		}
	}
}

/**
 * RFC-6201 Story C — normalize-stage empty-element cleanup.
 *
 * `removeEmptyElements` migrated verbatim from `src/standardize.ts` as part
 * of the normalize-stage boundary move. Behavior and DOM operations are
 * unchanged; this module owns the pass that removes empty elements
 * (deepest-first), honoring ALLOWED_EMPTY_ELEMENTS, the comma-span div
 * special case, and NBSP semantics, and treating `<br>` as an empty spacer.
 * The algorithm itself is unchanged in this move; replacing it is left for
 * later RFC-6201 work.
 */
export function removeEmptyElements(element: Element, debug: boolean = false): void {
	let removedCount = 0;

	const isEmptyElement = (el: Element): boolean => {
		if (ALLOWED_EMPTY_ELEMENTS.has(el.tagName.toLowerCase())) return false;

		// Special case: divs that only contain spans with commas
		if (el.tagName === 'DIV') {
			const children = el.children;
			if (children.length > 0) {
				let allCommaSpans = true;
				for (let i = 0; i < children.length; i++) {
					const child = children[i];
					if (!child) continue;
					if (child.tagName !== 'SPAN') { allCommaSpans = false; break; }
					const content = child.textContent?.trim() || '';
					if (content !== ',' && content !== '' && content !== ' ') { allCommaSpans = false; break; }
				}
				if (allCommaSpans) return true;
			}
		}

		const textContent = el.textContent || '';
		if (textContent.trim().length > 0 || textContent.includes('\u00A0')) return false;

		// Check if element has no meaningful children (no element children, only whitespace text)
		if (!el.hasChildNodes()) return true;
		const childNodes = el.childNodes;
		for (let i = 0; i < childNodes.length; i++) {
			const node = childNodes[i];
			if (!node) continue;
			// <br> elements are non-content spacers — treat them as empty
			if (isElement(node) && node.tagName.toLowerCase() === 'br') continue;
			if (!isTextNode(node)) return false;
			const nodeText = node.textContent || '';
			if (nodeText.trim().length > 0 || nodeText.includes('\u00A0')) return false;
		}
		return true;
	};

	// Process deepest-first in a single pass by reversing the element list
	// (querySelectorAll returns document order, reverse gives deepest last → first)
	const allElements = Array.from(element.querySelectorAll('*')).reverse();
	for (const el of allElements) {
		if (el.parentNode && isEmptyElement(el)) {
			el.remove();
			removedCount++;
		}
	}

	logDebug(debug, 'Removed empty elements:', removedCount);
}
