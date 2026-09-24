import { ALLOWED_EMPTY_ELEMENTS, BLOCK_LEVEL_ELEMENTS } from '../../constants';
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

/**
 * RFC-6201 Story C — normalize-stage br cleanup.
 *
 * `stripExtraBrElements` migrated verbatim from `src/standardize.ts` as part
 * of the normalize-stage boundary move. Behavior, ordering, and DOM operations
 * are unchanged; this module owns the pass that collapses runs of more than two
 * consecutive `<br>` elements and removes spacer `<br>` groups between
 * block-level siblings or at the end of blocks. The module-level `_debug` flag
 * was replaced by an explicit `debug` parameter at the move; the algorithm
 * itself is unchanged in this move; replacing it is left for later RFC-6201
 * work.
 */
export function stripExtraBrElements(element: Element, debug: boolean = false): void {
	let processedCount = 0;
	const startTime = Date.now();

	// Get all br elements directly
	const brElements = Array.from(element.getElementsByTagName('br'));

	// Keep track of consecutive br elements
	let consecutiveBrs: Element[] = [];

	// Helper to process collected br elements
	const processBrs = () => {
		if (consecutiveBrs.length > 2) {
			// Keep only two br elements
			for (let i = 2; i < consecutiveBrs.length; i++) {
				const extraBr = consecutiveBrs[i];
				if (!extraBr) continue;
				extraBr.remove();
				processedCount++;
			}
		}
		consecutiveBrs = [];
	};

	brElements.forEach(currentNode => {
		let isConsecutive = false;
		if (consecutiveBrs.length > 0) {
			const lastBr = consecutiveBrs[consecutiveBrs.length - 1];
			if (skipWhitespace(currentNode, 'previous') === lastBr) {
				isConsecutive = true;
			}
		}

		if (isConsecutive) {
			consecutiveBrs.push(currentNode);
		} else {
			processBrs();
			consecutiveBrs = [currentNode];
		}
	});

	processBrs();

	// Remove <br> elements (or groups of <br>) between block-level elements,
	// and trailing <br> inside blocks. CMS editors often insert standalone <br>
	// as spacers between paragraphs, figures, and headings. These are redundant
	// because block elements already produce spacing.
	const remainingBrs = Array.from(element.getElementsByTagName('br'));

	for (const br of remainingBrs) {
		const parent = br.parentElement;
		if (!parent) continue;
		if (br.closest('pre, code')) continue;

		const parentTag = parent.tagName.toLowerCase();

		// Case 1: <br> (or consecutive group) between block-level siblings
		// e.g. </p><br><p>, </figure><br><br><p>, </h2><br><p>
		if (BLOCK_LEVEL_ELEMENTS.has(parentTag) || parentTag === 'body') {
			const group: Element[] = [br];
			let scan = skipWhitespace(br, 'next');
			while (scan && isElement(scan) && scan.tagName.toLowerCase() === 'br') {
				group.push(scan);
				scan = skipWhitespace(scan, 'next');
			}

			const firstBr = group[0];
			const lastBr = group[group.length - 1];
			if (!firstBr || !lastBr) continue;
			const prev = skipWhitespace(firstBr, 'previous');
			const next = skipWhitespace(lastBr, 'next');
			const prevIsBlock = prev && isElement(prev) && BLOCK_LEVEL_ELEMENTS.has(prev.tagName.toLowerCase());
			const nextIsBlock = next && isElement(next) && BLOCK_LEVEL_ELEMENTS.has(next.tagName.toLowerCase());

			if ((prevIsBlock && nextIsBlock) || (prevIsBlock && !next) || !prev) {
				for (const b of group) {
					b.remove();
					processedCount++;
				}
				continue;
			}
		}

		// Case 2: trailing <br> inside a block element
		// e.g. <p>Some text. <br></p>
		if (BLOCK_LEVEL_ELEMENTS.has(parentTag)) {
			if (!skipWhitespace(br, 'next')) {
				br.remove();
				processedCount++;
			}
		}
	}

	const endTime = Date.now();
	logDebug(debug, 'Standardized br elements:', {
		removed: processedCount,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}

/** Walk siblings in one direction, skipping whitespace-only text nodes. */
/** Walk siblings in one direction, skipping whitespace-only text nodes. */
function skipWhitespace(node: Node, direction: 'previous' | 'next'): Node | null {
	const prop = direction === 'previous' ? 'previousSibling' : 'nextSibling';
	let sibling: Node | null = node[prop];
	while (sibling && isTextNode(sibling) && !sibling.textContent?.trim()) {
		sibling = sibling[prop];
	}
	return sibling;
}
