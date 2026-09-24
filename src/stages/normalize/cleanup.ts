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
