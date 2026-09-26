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
		// RFC-6201 Story C — snapshot the live children collection so removals
		// do not shift indices and skip adjacent empty descendants.
		const children = Array.from(owner.children);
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

	const isBr = (node: Node | null | undefined): node is Element =>
		!!node && isElement(node) && node.tagName.toLowerCase() === 'br';

	const isInsidePreOrCode = (node: Node): boolean => {
		for (let current: Node | null = node; current; current = current.parentElement) {
			if (!isElement(current)) continue;
			const tag = current.tagName.toLowerCase();
			if (tag === 'pre' || tag === 'code') return true;
		}
		return false;
	};

	// RFC-6201 — trailing <br> detection across transparent inline wrappers.
	// A <br> is effectively trailing when, climbing from the <br> upward
	// through inline wrappers, nothing (ignoring whitespace text) follows it
	// before the nearest block-level ancestor is closed.
	const isTransparentInline = (el: Element): boolean => {
		const tag = el.tagName.toLowerCase();
		return !BLOCK_LEVEL_ELEMENTS.has(tag) && tag !== 'body';
	};

	const isEffectivelyTrailingBr = (br: Element): boolean => {
		let scope: Node = br;
		let current: Element | null = br.parentElement;
		while (current) {
			if (skipWhitespace(scope, 'next')) return false;
			const tag = current.tagName.toLowerCase();
			if (BLOCK_LEVEL_ELEMENTS.has(tag)) return true;
			// Legacy DOM semantics: `body` is not in BLOCK_LEVEL_ELEMENTS, so a
			// <br> whose nearest block-level boundary is the body itself (e.g. a
			// trailing <br><br> pair closing a body-level inline run) does not
			// inherit trailing-spacer semantics.
			if (tag === 'body') return false;
			if (!isTransparentInline(current)) return false;
			scope = current;
			current = current.parentElement;
		}
		// Detached inline root (parentElement === null): we climbed out via
		// transparent wrappers, so the br is effectively trailing in that root.
		return scope !== br;
	};

	// Per-parent pass 1: runs of consecutive <br> siblings (ignoring
	// whitespace-only text nodes) longer than two keep only their first two.
	// This collapsing also applies inside pre/code, where spacer removal is
	// forbidden.
	const collapseRuns = (parent: Element): void => {
		let run: Element[] = [];
		const flushRun = () => {
			for (let i = 2; i < run.length; i++) {
				run[i]?.remove();
				processedCount++;
			}
			run = [];
		};
		const childNodes = parent.childNodes;
		for (let i = 0; i < childNodes.length; i++) {
			const node = childNodes[i];
			if (!node) continue;
			if (isBr(node)) {
				run.push(node);
				continue;
			}
			if (isTextNode(node) && !(node.textContent ?? '').trim()) continue;
			flushRun();
		}
		flushRun();
	};

	// Per-parent pass 2: <br> groups between block-level siblings, at the
	// start of a block, or trailing inside a block are redundant spacing.
	// CMS editors often insert standalone <br> as spacers between paragraphs,
	// figures, and headings; block elements already produce spacing.
	const removeSpacers = (parent: Element): void => {
		const parentTag = parent.tagName.toLowerCase();
		const parentIsBlock = BLOCK_LEVEL_ELEMENTS.has(parentTag) || parentTag === 'body';
		// Enter for block/body parents, and for transparent inline wrappers
		// (e.g. font/span) so trailing <br> buried inside them can be detected
		// via isEffectivelyTrailingBr against the nearest block ancestor.
		if (!parentIsBlock && !isTransparentInline(parent)) return;
		// pre/code subtrees only get run collapsing, never spacer removal.
		if (isInsidePreOrCode(parent)) return;

		const children = Array.from(parent.children);
		for (let i = 0; i < children.length; i++) {
			const node = children[i];
			if (!node || !isBr(node)) continue;

			// Build the consecutive <br> group starting at this node.
			const group: Element[] = [node];
			let lastIndex = i;
			for (let j = i + 1; j < children.length; j++) {
				const candidate = children[j];
				if (!candidate || !isBr(candidate)) break;
				if (skipWhitespace(candidate, 'previous') !== group[group.length - 1]) break;
				group.push(candidate);
				lastIndex = j;
			}

			const firstBr = group[0];
			const lastBr = group[group.length - 1];
			if (!firstBr || !lastBr) continue;
			const prev = skipWhitespace(firstBr, 'previous');
			const next = skipWhitespace(lastBr, 'next');
			const prevIsBlock = !!prev && isElement(prev) && BLOCK_LEVEL_ELEMENTS.has(prev.tagName.toLowerCase());
			const nextIsBlock = !!next && isElement(next) && BLOCK_LEVEL_ELEMENTS.has(next.tagName.toLowerCase());

			// Case 1: <br> group between block-level siblings, at block start,
			// or after a block at the end of the parent.
			// e.g. </p><br><p>, </figure><br><br><p>, </h2><br><p>
			// Only meaningful for direct children of a block-level parent.
			if (parentIsBlock && ((prevIsBlock && nextIsBlock) || (prevIsBlock && !next) || !prev)) {
				for (const br of group) {
					br.remove();
					processedCount++;
				}
				i = lastIndex;
				continue;
			}

			// Case 2: trailing <br> inside a block element
			// e.g. <p>Some text. <br></p>
			// A trailing <br> buried inside transparent inline wrappers
			// (e.g. <p><font>text<br></font></p>) inherits the trailing
			// semantics of its nearest block ancestor and is likewise
			// redundant spacing.
			if (isEffectivelyTrailingBr(node)) {
				node.remove();
				processedCount++;
			}
		}
	};

	// Explicit per-parent recursion over a childNodes snapshot: deep nodes are
	// processed before their own parent's br runs are handled. childNodes is a
	// live collection and JSDOM foster-parenting / sibling removals can
	// reparent or detach nodes mid-walk, so snapshot first and filter to
	// elements explicitly instead of relying on `children` recursion.
	const processParent = (parent: Element): void => {
		const childElements = Array.from(parent.childNodes).filter(isElement);
		for (const child of childElements) {
			processParent(child);
		}
		collapseRuns(parent);
		removeSpacers(parent);
		collapseRuns(parent);
	};

	processParent(element);

	const endTime = Date.now();
	logDebug(debug, 'Standardized br elements:', {
		removed: processedCount,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}

/** Walk siblings in one direction, skipping whitespace-only text nodes. */
function skipWhitespace(node: Node, direction: 'previous' | 'next'): Node | null {
	const prop = direction === 'previous' ? 'previousSibling' : 'nextSibling';
	let sibling: Node | null = node[prop];
	while (sibling && isTextNode(sibling) && !sibling.textContent?.trim()) {
		sibling = sibling[prop];
	}
	return sibling;
}
