import { INLINE_ELEMENTS, BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { isElement, isTextNode, isSVGElement, getComputedStyle, logDebug } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage whitespace standardization.
 *
 * `standardizeSpaces` migrated verbatim from `src/standardize.ts` as part
 * of the normalize-stage boundary move. Behavior and DOM operations are
 * unchanged; this module owns the pass that replaces non-breaking spaces
 * with regular spaces in text nodes, skipping pre, code, and SVG
 * subtrees. The algorithm itself is unchanged in this move; replacing it
 * is left for later RFC-6201 work.
 *
 * `removeEmptyLines` (plus its private helpers `moveWhitespaceOutside`,
 * `isFootnoteRef`, and `isTightInline`) likewise migrated verbatim from
 * `src/standardize.ts`. Behavior, the `Document` parameter, and the call
 * order of the two passes are unchanged; the only difference is that the
 * module-level `_debug` flag became an explicit `debug` parameter.
 */
export function standardizeSpaces(element: Element): void {
	const processNode = (node: Node) => {
		// Skip pre, code, and SVG elements
		if (isElement(node)) {
			const tag = (node as Element).tagName.toLowerCase();
			if (tag === 'pre' || tag === 'code' || isSVGElement(node as Element)) {
				return;
			}
		}

		// Process text nodes
		if (isTextNode(node)) {
			const text = node.textContent || '';
			// Replace &nbsp; with regular spaces, preserving them between words
			const newText = text.replace(/\xA0/g, ' ');

			if (newText !== text) {
				node.textContent = newText;
			}
		}

		// Process children recursively
		if (node.hasChildNodes()) {
			Array.from(node.childNodes).forEach(processNode);
		}
	};

	processNode(element);
}

function moveWhitespaceOutside(node: Element, doc: Document, direction: 'leading' | 'trailing'): number {
	const child = direction === 'leading' ? node.firstChild : node.lastChild;
	if (!child || !isTextNode(child)) return 0;

	const text = child.textContent || '';
	const trimmed = direction === 'leading' ? text.replace(/^\s+/, '') : text.replace(/\s+$/, '');
	if (trimmed === text || !node.parentNode) return 0;

	child.textContent = trimmed;

	// Ensure a space exists on the outside
	const neighbor = direction === 'leading' ? node.previousSibling : node.nextSibling;
	const neighborHasSpace = neighbor && isTextNode(neighbor) && (
		direction === 'leading'
			? (neighbor.textContent || '').endsWith(' ')
			: (neighbor.textContent || '').startsWith(' ')
	);

	if (!neighborHasSpace) {
		const insertBefore = direction === 'leading' ? node : node.nextSibling;
		node.parentNode.insertBefore(doc.createTextNode(' '), insertBefore);
	}

	return 1;
}

// Standardized footnote reference (<sup id="fnref:N">) produced by standardizeFootnotes,
// which runs earlier in the pipeline. These markers attach to the preceding word.
function isFootnoteRef(node: Node): boolean {
	return isElement(node) &&
		(node as Element).tagName.toLowerCase() === 'sup' &&
		((node as Element).getAttribute('id') || '').startsWith('fnref:');
}

// sub/sup/code sit tight against neighbours (H<sub>2</sub>O, 10<sup>n</sup>, inline code).
// The space-insertion pass below recovers gaps lost when spans are stripped; these tags
// never wanted that separator. Footnote <sup id="fnref:N"> is not tight: those hug the
// preceding word via isFootnoteRef, but following prose still needs a separator.
const TIGHT_INLINE = new Set(['sub', 'sup', 'code']);

function isTightInline(node: Node): boolean {
	return isElement(node) && TIGHT_INLINE.has(node.tagName.toLowerCase()) && !isFootnoteRef(node);
}

// RFC-6201 Story C — a child can participate in an inline separator only if it
// lays out inline. Text nodes always do; elements do unless they belong to the
// BLOCK_LEVEL_ELEMENTS semantic set, with computed display as the fallback for
// styled/unknown elements. Block children (e.g. div > p + p) must never receive
// an inline separator, while inline children inside a block parent (p > span +
// span) still do — classification happens at the child boundary, not the
// parent's.
function isInlineBoundaryNode(node: Node): boolean {
	if (isTextNode(node)) return true;
	if (!isElement(node)) return false;
	const tag = node.tagName.toLowerCase();
	if (BLOCK_LEVEL_ELEMENTS.has(tag)) return false;
	// Computed display is a fallback for styled/unknown elements; when styles
	// are unavailable (e.g. linkedom), non-block tags are treated as inline.
	const display = getComputedStyle(node)?.display;
	if (!display) return true;
	return !display.startsWith('block') && display !== 'flex' && display !== 'grid' && display !== 'list-item' && display !== 'table';
}

export function removeEmptyLines(element: Element, doc: Document, debug: boolean = false): void {
	let removedCount = 0;
	const startTime = Date.now();

	// First pass: remove empty text nodes
	const removeEmptyTextNodes = (node: Node) => {
		// Skip if inside pre or code
		if (isElement(node)) {
			const tag = (node as Element).tagName.toLowerCase();
			if (tag === 'pre' || tag === 'code') {
				return;
			}
		}

		// Process children first (depth-first)
		const children = Array.from(node.childNodes);
		children.forEach(removeEmptyTextNodes);

		// Then handle this node
		if (isTextNode(node)) {
			const text = node.textContent || '';
			// If it's completely empty or just zero-width/invisible characters, remove it
			// Preserve nodes with regular spaces or &nbsp; as they may separate words
			if (!text || /^[\u200C\u200B\u200D\u200E\u200F\uFEFF]*$/.test(text)) {
				node.parentNode?.removeChild(node);
				removedCount++;
			} else {
				// Clean up the text content while preserving important spaces
				// Collapse newlines to spaces (CSS white-space: normal behavior)
				const newText = text
					.replace(/[\n\r]+/g, ' ') // Newlines -> spaces
					.replace(/\t+/g, ' ') // Tabs -> spaces
					.replace(/ {2,}/g, ' ') // 2+ spaces -> 1 space
					.replace(/^[ ]+$/, ' ') // Multiple spaces between elements -> single space
					.replace(/\s+([,.!?:;])/g, '$1') // Remove spaces before punctuation
					// Clean up zero-width characters (except ZWNJ \u200C used in Farsi) and multiple non-breaking spaces
					.replace(/[\u200B\u200D\u200E\u200F\uFEFF]+/g, '')
					.replace(/(?:\xA0){2,}/g, '\xA0'); // Multiple &nbsp; -> single &nbsp;

				if (newText !== text) {
					node.textContent = newText;
					removedCount += text.length - newText.length;
				}
			}
		}
	};

	// Second pass: clean up empty elements and normalize spacing
	const cleanupEmptyElements = (node: Node) => {
		if (!isElement(node)) return;

		// Skip pre and code elements
		const tag = node.tagName.toLowerCase();
		if (tag === 'pre' || tag === 'code') {
			return;
		}

		// Process children first (depth-first)
		Array.from(node.childNodes)
			.filter(isElement)
			.forEach(cleanupEmptyElements);

		// Then normalize this element's whitespace
		node.normalize(); // Combine adjacent text nodes

		// Special handling for block elements
		const isBlockElement = getComputedStyle(node)?.display === 'block';

		// Remove whitespace-only text nodes at start/end
		const whitespacePattern = isBlockElement ? /^[\n\r\t \u200C\u200B\u200D\u200E\u200F\uFEFF\xA0]*$/ : /^[\n\r\t\u200C\u200B\u200D\u200E\u200F\uFEFF]*$/;

		while (node.firstChild &&
			   isTextNode(node.firstChild) &&
			   (node.firstChild.textContent || '').match(whitespacePattern)) {
			node.removeChild(node.firstChild);
			removedCount++;
		}

		while (node.lastChild &&
			   isTextNode(node.lastChild) &&
			   (node.lastChild.textContent || '').match(whitespacePattern)) {
			node.removeChild(node.lastChild);
			removedCount++;
		}

		// For inline elements, move leading/trailing spaces outside the element
		if (!isBlockElement && INLINE_ELEMENTS.has(tag) && node.parentNode) {
			removedCount += moveWhitespaceOutside(node, doc, 'leading');
			removedCount += moveWhitespaceOutside(node, doc, 'trailing');
		}

		// Ensure there's a space between inline-adjacent children if needed.
		// This runs for block parents too: inline/text children inside a block
		// (p > span + span) still need separators — only pairs where either side
		// is itself a block boundary are skipped.
		{
			const children = Array.from(node.childNodes);
			for (let i = 0; i < children.length - 1; i++) {
				const current = children[i];
				const next = children[i + 1];
				if (!current || !next) continue;

				// Only add space between elements or between element and text
				if (isElement(current) || isElement(next)) {
					// A block child on either side terminates the inline run
					if (!isInlineBoundaryNode(current) || !isInlineBoundaryNode(next)) {
						continue;
					}

					// sub/sup/code never take an inserted separator
					if (isTightInline(current) || isTightInline(next)) {
						continue;
					}

					// Get the text content
					const nextContent = next.textContent || '';
					const currentContent = current.textContent || '';

					// Don't add space if:
					// 1. Next is a footnote reference — markers hug the preceding word
					// 2. Next content starts with punctuation, a closing quote or bracket, or a dash
					// 3. Current content ends with punctuation, an opening quote or bracket, or a dash
					// 4. There's already a space
					const nextIsFootnoteRef = isFootnoteRef(next);
					const nextStartsWithPunctuation = nextContent.match(/^[,.!?:;)\]”’—–]/);
					const currentEndsWithPunctuation = currentContent.match(/[,.!?:;(\[“‘—–]\s*$/);

					const hasSpace = (isTextNode(current) &&
									(current.textContent || '').endsWith(' ')) ||
									(isTextNode(next) &&
									(next.textContent || '').startsWith(' '));

					// Only add space if none of the above conditions are true
					if (!nextIsFootnoteRef &&
						!nextStartsWithPunctuation &&
						!currentEndsWithPunctuation &&
						!hasSpace) {
						const space = doc.createTextNode(' ');
						node.insertBefore(space, next);
					}
				}
			}
		}
	};

	// Run both passes
	removeEmptyTextNodes(element);
	cleanupEmptyElements(element);

	const endTime = Date.now();
	logDebug(debug, 'Removed empty lines:', {
		charactersRemoved: removedCount,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}
