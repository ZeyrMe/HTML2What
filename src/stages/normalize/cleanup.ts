import { ALLOWED_EMPTY_ELEMENTS, BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { isElement, isTextNode, logDebug } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage comment cleanup.
 *
 * Stage-native pass that strips HTML comment nodes from the root subtree,
 * preserving elements and text. Nested comments are removed in a single
 * call via recursive child traversal.
 */
export function removeHtmlComments(element: Element, debug: boolean = false): void {
	let removedCount = 0;

	const collectComments = (node: Node, comments: Node[]): void => {
		const children = node.childNodes;
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			if (!child) continue;
			if (child.nodeType === 8 /* Node.COMMENT_NODE */) {
				comments.push(child);
			} else {
				collectComments(child, comments);
			}
		}
	};

	const comments: Node[] = [];
	collectComments(element, comments);
	for (const node of comments) {
		node.parentNode?.removeChild(node);
		removedCount++;
	}

	logDebug(debug, 'Removed HTML comments:', removedCount);
}

/**
 * RFC-6201 Story C — normalize-stage divider cleanup.
 *
 * Stage-native pass: collapses consecutive `<hr>` elements separated only by
 * whitespace text into a single divider within the root and every descendant
 * element, then trims leading/trailing `<hr>` elements from the passed root
 * only. Nested elements are never trimmed just for starting/ending with an
 * `<hr>` themselves.
 */
export function removeOrphanedDividers(element: Element): void {
	const isDivider = (node: Node | null): boolean =>
		!!node && isElement(node) && (node as Element).tagName.toLowerCase() === 'hr';

	const isBlankText = (node: Node): boolean =>
		isTextNode(node) && !(node.textContent || '').trim();

	// Collapse divider runs: within each element, remove any <hr> that is
	// preceded (ignoring whitespace text) by another <hr> in the same parent.
	const collapseDividerRuns = (owner: Element): void => {
		const children = Array.from(owner.childNodes);
		let seenDivider = false;
		for (const child of children) {
			if (isDivider(child)) {
				if (seenDivider) {
					child.remove();
					continue;
				}
				seenDivider = true;
			} else if (!isBlankText(child)) {
				seenDivider = false;
			}
		}
	};

	const walk = (owner: Element): void => {
		collapseDividerRuns(owner);
		const children = owner.children;
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			if (!child || child.tagName.toLowerCase() === 'hr') continue;
			walk(child);
		}
	};

	// Trim leading/trailing <hr> elements of the passed root only. Nested
	// block elements are never removed merely for starting/ending with an <hr>.
	const trimRootEdges = (): void => {
		let first: Node | null = element.firstChild;
		while (first && isBlankText(first)) first = first.nextSibling;
		if (first && isDivider(first)) first.parentNode?.removeChild(first);

		let last: Node | null = element.lastChild;
		while (last && isBlankText(last)) last = last.previousSibling;
		if (last && isDivider(last)) last.parentNode?.removeChild(last);
	};

	walk(element);
	trimRootEdges();
	trimRootEdges();
}

/**
 * RFC-6201 Story C — normalize-stage empty-element cleanup.
 *
 * Removes empty elements (deepest-first), honoring
 * ALLOWED_EMPTY_ELEMENTS, the comma-span div special case, and NBSP
 * semantics, and treating `<br>` as an empty spacer.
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

	// Post-order traversal: children are processed (and possibly removed)
	// before their parent is evaluated, so empty parents become removable
	// in the same pass. Only descendants of the passed root are visited;
	// the root itself is never removed.
	const removeEmptyDescendants = (owner: Element): void => {
		const children = owner.children;
		for (let i = 0; i < children.length; i++) {
			const child = children[i];
			if (!child) continue;
			removeEmptyDescendants(child);
			if (isEmptyElement(child)) {
				child.remove();
				removedCount++;
			}
		}
	};

	removeEmptyDescendants(element);

	logDebug(debug, 'Removed empty elements:', removedCount);
}

/**
 * RFC-6201 Story C — normalize-stage br cleanup.
 *
 * Collapses runs of more than two
 * consecutive `<br>` elements and removes spacer `<br>` groups between
 * block-level siblings or at the end of blocks.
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
