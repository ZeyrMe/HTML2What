import {
	BLOCK_ELEMENTS_SET,
	BLOCK_ELEMENTS_SELECTOR,
	BLOCK_LEVEL_ELEMENTS,
	PRESERVE_ELEMENTS,
	INLINE_ELEMENTS,
	ALLOWED_EMPTY_ELEMENTS
} from './constants';

import { removePermalinkAnchors, removeTrailingHeadings, standardizeHeadingTitles } from './stages/normalize/headings';
import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './stages/normalize/cleanup';
import { removeEmptyLines, standardizeSpaces } from './stages/normalize/whitespace';
import { replaceCustomElements } from './stages/normalize/custom-elements';
import { unwrapLayoutTables } from './stages/normalize/tables';
import { convertDataAsSpans, convertBlockSpans, unwrapBareSpans, standardizeDropCaps } from './stages/normalize/spans';
import { stripUnwantedAttributes } from './stages/normalize/attributes';
import { resolveSvgColors } from './stages/normalize/svg';
import { isElement, isTextNode, isSVGElement, logDebug } from './utils';
import { getClassName } from './utils/dom';
import { standardizeElements } from './stages/normalize/elements';

// Module-level debug flag, set by standardizeContent for child functions
let _debug = false;

// Element standardization rules
// Maps selectors to their target HTML element name
// The rule type and role-based block/list rules live in
// ./stages/normalize/blocks (RFC-6201 Story C normalize-stage migration).


/**
 * Cleanup pass for HTML built by a site extractor.
 *
 * Extractor output skips standardizeContent entirely (see _sanitizeExtractorHtml),
 * so without this it keeps everything the site put there: every `style`, `class`,
 * and `id` lifted along with the message body, plus the `<div><br></div>` spacers
 * rich-text composers emit for a paragraph break. A Gmail thread arrives as a stack
 * of divs each repeating the sender's font stack, every other one holding nothing
 * but a line break.
 *
 * This is the subset of standardizeContent's steps that applies to already-built
 * markup, in the same relative order. It lives here rather than at the call site so
 * that "which steps, and in what order" stays with the module that owns them.
 */
export function standardizeExtractorOutput(element: Element, debug: boolean = false): void {
	_debug = debug;

	stripUnwantedAttributes(element, debug, true);
	// standardizeContent likewise skips this in debug mode, to keep the structure
	// inspectable.
	if (!debug) removeEmptyElements(element, debug);
	stripExtraBrElements(element, debug);
}

export function standardizeContent(element: Element, metadata: { readonly title: string }, doc: Document, debug: boolean = false, subProfile?: Record<string, number>): void {
	_debug = debug;

	const step = subProfile
		? <T>(name: string, fn: () => T): T => {
			const t = performance.now();
			const r = fn();
			subProfile[name] = (subProfile[name] ?? 0) + Math.round(performance.now() - t);
			return r;
		}
		: <T>(_: string, fn: () => T): T => fn();

	step('standardizeDropCaps', () => standardizeDropCaps(element, debug));
	step('standardizeSpaces', () => standardizeSpaces(element));
	step('removeHtmlComments', () => removeHtmlComments(element, debug));
	step('standardizeHeadings', () => standardizeHeadingTitles(element, metadata.title, doc));
	step('standardizeElements', () => standardizeElements(element, doc, debug, subProfile));
	step('resolveSvgColors', () => resolveSvgColors(element, doc));

	if (!debug) {
		step('replaceCustomElements', () => replaceCustomElements(element, doc, debug));
		step('convertDataAsSpans', () => convertDataAsSpans(element, doc, debug));
		step('convertBlockSpans', () => convertBlockSpans(element, doc, debug));
		step('unwrapLayoutTables', () => unwrapLayoutTables(element, debug));
		step('flattenWrapperElements[1]', () => flattenWrapperElements(element, doc));
		step('removePermalinkAnchors', () => removePermalinkAnchors(element));
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('unwrapBareSpans', () => unwrapBareSpans(element, debug));

		step('unwrapSpecialLinks', () => {
			// Unwrap links inside inline code — markdown can't render links in backtick code
			Array.from(element.querySelectorAll('code a')).forEach(unwrapElement);
			// Unwrap javascript: links — keep text, remove the link
			Array.from(element.querySelectorAll('a[href^="javascript:"]')).forEach(unwrapElement);
			// Restructure links that wrap block content containing a heading (e.g. article cards).
			// <a href="/x"><h2>Title</h2><p>desc</p></a>
			// → <h2><a href="/x">Title</a></h2><p>desc</p>
			// This produces valid HTML that any markdown converter handles correctly.
			Array.from(element.querySelectorAll('a')).forEach(link => {
				const href = link.getAttribute('href');
				if (!href || href.startsWith('#')) return;
				const heading = Array.from(link.children).find(
					c => /^H[1-6]$/.test(c.nodeName)
				) as Element | undefined;
				if (!heading) return;
				// Move the href into the heading by wrapping its children in a new <a>
				const innerLink = doc.createElement('a');
				innerLink.setAttribute('href', href);
				while (heading.firstChild) innerLink.appendChild(heading.firstChild);
				heading.appendChild(innerLink);
				// Unwrap the outer <a>, leaving the heading and siblings in place
				unwrapElement(link);
			});
			// Unwrap anchor links that wrap headings (e.g. clickable section headers)
			Array.from(element.querySelectorAll('a[href^="#"]')).forEach(link => {
				if (link.querySelector('h1, h2, h3, h4, h5, h6')) {
					unwrapElement(link);
				}
			});
		});

		step('removeObsoleteElements', () => element.querySelectorAll('object, embed, applet').forEach(el => el.remove()));
		step('removeEmptyElements', () => removeEmptyElements(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('removeOrphanedDividers[1]', () => removeOrphanedDividers(element));
		step('flattenWrapperElements[2]', () => flattenWrapperElements(element, doc));
		step('removeOrphanedDividers[2]', () => removeOrphanedDividers(element));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		step('removeEmptyLines', () => removeEmptyLines(element, doc, debug));
	} else {
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		logDebug(_debug, 'Debug mode: Skipping div flattening to preserve structure');
	}
}

// RFC-4403 Story C: `wrapPreformattedCode` (wrapping inline-styled
// white-space:pre <code> in <pre>) moved to the unified `code.recover`
// handler (`src/stages/recover/code.ts`); its `codeLooksBlockLevel` guard
// reads the same inline-style evidence.

// RFC-6201 Story C: `standardizeSpaces` and `removeEmptyLines` (with its
// private helpers) now live in ./stages/normalize/whitespace
// (normalize-stage boundary migration); the algorithm bodies are unchanged
// by the move, and debug is passed explicitly. Likewise `removeTrailingHeadings`
// now lives in ./stages/normalize/headings (debug passed explicitly) and
// `replaceCustomElements` now lives in ./stages/normalize/custom-elements
// (debug passed explicitly; boundary move, algorithm unchanged), and
// `unwrapLayoutTables` now lives in ./stages/normalize/tables (debug passed
// explicitly; boundary move, algorithm unchanged).
// `stripUnwantedAttributes` (with its helper `filterExtractorClasses`) now
// lives in ./stages/normalize/attributes (debug passed explicitly; boundary
// move, algorithm unchanged).

function unwrapElement(el: Element): void {
	while (el.firstChild) {
		el.parentNode?.insertBefore(el.firstChild, el);
	}
	el.remove();
}

// RFC-6201 Story C: `resolveSvgColors` and its SVG fallback helpers
// (`hasStyleProp`, `applySvgFallbackStyles`, `resolveTailwindClasses`) now
// live in ./stages/normalize/svg (normalize-stage boundary migration); the
// algorithm bodies are unchanged by the move, and no module-level debug
// state is involved.

// RFC-6201 Story C: `standardizeElements` (with its private
// `ELEMENT_STANDARDIZATION_RULES` composition) now lives in
// ./stages/normalize/elements (normalize-stage boundary migration); the
// algorithm body is unchanged by the move, and debug is passed explicitly.

function flattenWrapperElements(element: Element, doc: Document): void {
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

		// Preserve callout structure (div.callout[data-callout] and children)
		if (el.getAttribute('data-callout') || el.closest?.('[data-callout]')) return true;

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
		// Get all wrapper elements
		const allElements = Array.from(element.querySelectorAll(BLOCK_ELEMENTS_SELECTOR))
			.sort((a, b) => {
				// Count nesting depth
				const getDepth = (el: Element): number => {
					let depth = 0;
					let parent = el.parentElement;
					while (parent) {
						const parentTag = parent.tagName.toLowerCase();
						if (BLOCK_ELEMENTS_SET.has(parentTag)) depth++;
						parent = parent.parentElement;
					}
					return depth;
				};
				return getDepth(b) - getDepth(a); // Process deepest first
			});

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
		const remainingElements = Array.from(element.querySelectorAll(BLOCK_ELEMENTS_SELECTOR));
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
	logDebug(_debug, 'Flattened wrapper elements:', {
		count: processedCount,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}
