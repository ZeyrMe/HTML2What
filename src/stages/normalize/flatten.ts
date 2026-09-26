import {
	BLOCK_ELEMENTS_SET,
	BLOCK_LEVEL_ELEMENTS,
	PRESERVE_ELEMENTS,
	INLINE_ELEMENTS,
	ALLOWED_EMPTY_ELEMENTS
} from '../../constants';
import { isElement, isTextNode, isSVGElement, logDebug } from '../../utils';
import { getClassName } from '../../utils/dom';

/**
 * RFC-6201 Story C — normalize-stage wrapper flattening.
 *
 * `flattenWrapperElements` (with its private helpers `hasDirectInlineContent`,
 * `shouldPreserveElement`, `isWrapperElement`, `processElement`,
 * `processTopLevelElements`, `processRemainingElements`, and `finalCleanup`)
 * migrated verbatim from `src/standardize.ts` as part of the normalize-stage
 * boundary move. Behavior, DOM operations, recursion/processing order, the
 * `Date.now` timing semantics, and the `do/while` fixed-point loop are
 * unchanged. The module-level `_debug` flag was replaced by an explicit
 * `debug` parameter at the move. The block-element collection in
 * `processRemainingElements` and `finalCleanup` has since been rewritten as
 * an explicit local recursion (replacing the traversal), and this pass's
 * traversal replacement is complete. Call sites keep the step names
 * `flattenWrapperElements[1]` and `flattenWrapperElements[2]`.
 */
/**
 * RFC-6201 Story C — self-inclusive, root-bounded callout ancestor check.
 *
 * Walks from `el` up through `parentElement` until the flatten `root` is
 * reached (inclusive); an element has a callout ancestor if any visited
 * element carries the `data-callout` attribute (presence, not value).
 */
function hasCalloutAncestorWithinRoot(el: Element, root: Element): boolean {
	let current: Element | null = el;
	while (current) {
		if (current.hasAttribute('data-callout')) return true;
		if (current === root) return false;
		current = current.parentElement;
	}
	return false;
}

export function flattenWrapperElements(element: Element, doc: Document, debug: boolean = false): void {
	let processedCount = 0;
	const startTime = Date.now();

	// Process in batches to maintain performance
	let keepProcessing = true;

	// Helper function to check if an element directly contains inline content
	// This helps prevent unwrapping divs that visually act as paragraphs.
	function hasDirectInlineContent(el: Element): boolean {
		for (const child of el.childNodes) {
			// Check for non-empty text nodes
			if (isTextNode(child) && child.textContent?.trim()) {
				return true;
			}
			// Check for element nodes that are considered inline
			if (isElement(child) && INLINE_ELEMENTS.has(child.nodeName.toLowerCase())) {
				return true;
			}
		}
		return false;
	}

	const shouldPreserveElement = (el: Element): boolean => {
		const tagName = el.tagName.toLowerCase();

		// Preserve SVG elements and all their children
		if (isSVGElement(el)) return true;

		// Check if element should be preserved
		if (PRESERVE_ELEMENTS.has(tagName)) return true;

		// Preserve callout structure (div.callout[data-callout] and children).
		// RFC-6201 Story C — selector-free ancestor check via the local
		// parentElement walk helper (see hasCalloutAncestorWithinRoot).
		if (hasCalloutAncestorWithinRoot(el, element)) return true;

		// Check for semantic roles
		const role = el.getAttribute('role');
		if (role && ['article', 'main', 'navigation', 'banner', 'contentinfo'].includes(role)) {
			return true;
		}

		// Check for semantic classes
		const className = getClassName(el);
		if (className && className.toLowerCase().match(/(?:article|main|content|footnote|reference|bibliography)/)) {
			return true;
		}

		// Check if element contains mixed content types that should be preserved
		const children = Array.from(el.children);
		const hasPreservedElements = children.some(child =>
			PRESERVE_ELEMENTS.has(child.tagName.toLowerCase()) ||
			child.getAttribute('role') === 'article' ||
			!!getClassName(child) && getClassName(child).toLowerCase().match(/(?:article|main|content|footnote|reference|bibliography)/)
		);
		if (hasPreservedElements) return true;

		return false;
	};

	const isWrapperElement = (el: Element): boolean => {
		// If it directly contains inline content, it's NOT a wrapper
		if (hasDirectInlineContent(el)) {
			return false;
		}

		// Check if it's just empty space
		if (!el.textContent?.trim()) return true;

		// Check if it only contains other block elements
		const children = Array.from(el.children);
		if (children.length === 0) return true;

		// Check if all children are block elements
		const allBlockElements = children.every(child => {
			return BLOCK_LEVEL_ELEMENTS.has(child.tagName.toLowerCase());
		});
		if (allBlockElements) return true;

		// Check for common wrapper patterns
		const className = getClassName(el).toLowerCase();
		const isWrapper = /(?:wrapper|container|layout|row|col|grid|flex|outer|inner|content-area)/i.test(className);
		if (isWrapper) return true;

		// Check if it has excessive whitespace or empty text nodes
		const textNodes = Array.from(el.childNodes).filter(node =>
			isTextNode(node) && node.textContent?.trim()
		);
		if (textNodes.length === 0) return true;

		// Check if it only contains block elements
		const hasOnlyBlockElements = children.length > 0 && !children.some(child => {
			const tag = child.tagName.toLowerCase();
			return INLINE_ELEMENTS.has(tag);
		});
		if (hasOnlyBlockElements) return true;

		return false;
	};

	// Function to process a single element
	const processElement = (el: Element): boolean => {
		// Skip processing if element has been removed or should be preserved
		if (!el.parentNode || shouldPreserveElement(el)) return false;
		const tagName = el.tagName.toLowerCase();

		// Case 1: Element is truly empty (no text content, no child elements) and not self-closing
		if (!ALLOWED_EMPTY_ELEMENTS.has(tagName) && !el.children.length && !el.textContent?.trim()) {
			el.remove();
			processedCount++;
			return true;
		}

		// Case 2: Top-level element - be more aggressive
		if (el.parentElement === element) {
			const children = Array.from(el.children);
			const hasOnlyBlockElements = children.length > 0 && !children.some(child => {
				const tag = child.tagName.toLowerCase();
				return INLINE_ELEMENTS.has(tag);
			});

			if (hasOnlyBlockElements) {
				const fragment = doc.createDocumentFragment();
				while (el.firstChild) {
					fragment.appendChild(el.firstChild);
				}
				el.replaceWith(fragment);
				processedCount++;
				return true;
			}
		}

		// Case 3: Wrapper element - merge up aggressively
		if (isWrapperElement(el)) {
			const fragment = doc.createDocumentFragment();
			while (el.firstChild) {
				fragment.appendChild(el.firstChild);
			}
			el.replaceWith(fragment);
			processedCount++;
			return true;
		}

		// Case 4: Element only contains text and/or inline elements - convert to paragraph
		const childNodes = Array.from(el.childNodes);
		const hasOnlyInlineOrText = childNodes.length > 0 && childNodes.every(child =>
			(isTextNode(child)) ||
			(isElement(child) && INLINE_ELEMENTS.has(child.nodeName.toLowerCase()))
		);

		if (hasOnlyInlineOrText && el.textContent?.trim()) { // Ensure there's actual content
			const p = doc.createElement('p');
			// RFC-4402 Story C: preserve math recover payload markers — a block
			// marker div (text-only by construction) would otherwise lose its
			// `data-defuddle-math*` attributes here and fall back to escaped text.
			for (const attr of Array.from(el.attributes)) {
				if (attr.name.startsWith('data-defuddle-math')) {
					p.setAttribute(attr.name, attr.value);
				}
			}
			// Move all children (including inline tags like <font>) to the new <p>
			while (el.firstChild) {
				p.appendChild(el.firstChild);
			}
			el.replaceWith(p);
			processedCount++;
			return true;
		}

		// Case 5: Element has single child - unwrap only if child is block-level
		if (el.children.length === 1) {
			const child = el.firstElementChild;
			if (!child) return false;
			const childTag = child.tagName.toLowerCase();

			// Only unwrap if the single child is a block element and not preserved
			if (BLOCK_ELEMENTS_SET.has(childTag) && !shouldPreserveElement(child)) {
				el.replaceWith(child);
				processedCount++;
				return true;
			}
		}

		// Case 6: Deeply nested element - merge up
		let nestingDepth = 0;
		let parent = el.parentElement;
		while (parent) {
			const parentTag = parent.tagName.toLowerCase();
			if (BLOCK_ELEMENTS_SET.has(parentTag)) {
				nestingDepth++;
			}
			parent = parent.parentElement;
		}

		// Only unwrap if nested AND does not contain direct inline content
		if (nestingDepth > 0 && !hasDirectInlineContent(el)) {
			const fragment = doc.createDocumentFragment();
			while (el.firstChild) {
				fragment.appendChild(el.firstChild);
			}
			el.replaceWith(fragment);
			processedCount++;
			return true;
		}

		return false;
	};

	// RFC-6201 Story C — explicit local recursion instead of
	// `querySelectorAll(BLOCK_ELEMENTS_SELECTOR)` full-tree scans.
	// Postorder (deepest-first): descendants are collected before their
	// ancestors, and same-level siblings keep document order.
	const collectBlockElementsDeepestFirst = (parent: Element, output: Element[]): void => {
		for (const child of Array.from(parent.children)) {
			collectBlockElementsDeepestFirst(child, output);
			if (BLOCK_ELEMENTS_SET.has(child.tagName.toLowerCase())) {
				output.push(child);
			}
		}
	};

	// Preorder: keeps the original `querySelectorAll` document order.
	const collectBlockElements = (parent: Element, output: Element[]): void => {
		for (const child of Array.from(parent.children)) {
			if (BLOCK_ELEMENTS_SET.has(child.tagName.toLowerCase())) {
				output.push(child);
			}
			collectBlockElements(child, output);
		}
	};

	// First pass: Process top-level wrapper elements
	const processTopLevelElements = () => {
		const topElements = Array.from(element.children).filter(
			el => BLOCK_ELEMENTS_SET.has(el.tagName.toLowerCase())
		);

		let modified = false;
		topElements.forEach(el => {
			if (processElement(el)) {
				modified = true;
			}
		});
		return modified;
	};

	// Second pass: Process remaining wrapper elements from deepest to shallowest
	const processRemainingElements = () => {
		// Get all wrapper elements (deepest first via postorder collection; the
		// previous depth-sort produced the same ordering semantics)
		const allElements: Element[] = [];
		collectBlockElementsDeepestFirst(element, allElements);

		let modified = false;
		allElements.forEach(el => {
			if (processElement(el)) {
				modified = true;
			}
		});
		return modified;
	};

	// Final cleanup pass - aggressively flatten remaining wrapper elements
	const finalCleanup = () => {
		const remainingElements: Element[] = [];
		collectBlockElements(element, remainingElements);
		let modified = false;

		remainingElements.forEach(el => {
			// Check if element only contains paragraphs
			const children = Array.from(el.children);
			const onlyParagraphs = children.length > 0 && children.every(child => child.tagName.toLowerCase() === 'p');

			// Unwrap if it only contains paragraphs OR is a non-preserved wrapper element
			if (onlyParagraphs || (!shouldPreserveElement(el) && isWrapperElement(el))) {
				const fragment = doc.createDocumentFragment();
				while (el.firstChild) {
					fragment.appendChild(el.firstChild);
				}
				el.replaceWith(fragment);
				processedCount++;
				modified = true;
			}
		});
		return modified;
	};

	// Execute all passes until no more changes
	do {
		keepProcessing = false;
		if (processTopLevelElements()) keepProcessing = true;
		if (processRemainingElements()) keepProcessing = true;
		if (finalCleanup()) keepProcessing = true;
	} while (keepProcessing);

	const endTime = Date.now();
	logDebug(debug, 'Flattened wrapper elements:', {
		count: processedCount,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}
