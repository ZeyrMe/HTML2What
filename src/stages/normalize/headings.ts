import { ALLOWED_ATTRIBUTES } from "../../constants";
import { isElement, isTextNode, logDebug, normalizeText } from "../../utils";
import { transferContent } from "../../utils/dom";

/**
 * Heading title normalization (RFC-6201 Story C boundary migration):
 * demote H1s to H2s (copying allowed attributes), then drop the first H2
 * when its text — with permalink anchor text subtracted — matches the page
 * metadata title. Migrated verbatim from src/standardize.ts; call site and
 * ordering (`standardizeHeadings` step) are unchanged.
 */
export function standardizeHeadingTitles(element: Element, title: string, doc: Document): void {
	// Local preorder walk over childNodes (root excluded, document order),
	// matching the legacy `getElementsByTagName` descendant semantics.
	const collectByTag = (root: Element, lowerTag: string): Element[] => {
		const found: Element[] = [];
		const childNodes = root.childNodes;
		for (let i = 0; i < childNodes.length; i++) {
			const child = childNodes[i];
			if (!child || !isElement(child)) continue;
			if (child.tagName.toLowerCase() === lowerTag) {
				found.push(child);
			}
			found.push(...collectByTag(child, lowerTag));
		}
		return found;
	};

	collectByTag(element, 'h1').forEach(h1 => {
		const h2 = doc.createElement('h2');
		transferContent(h1, h2);
		// Copy allowed attributes
		Array.from(h1.attributes).forEach(attr => {
			if (ALLOWED_ATTRIBUTES.has(attr.name)) {
				h2.setAttribute(attr.name, attr.value);
			}
		});
		h1.parentNode?.replaceChild(h2, h1);
	});

	// Remove first H2 if it matches title. The collection is re-read after
	// the h1 -> h2 conversion so converted headings are candidates too.
	const h2s = collectByTag(element, 'h2');
	if (h2s.length > 0) {
		const firstH2 = h2s[0];
		if (!firstH2) return;
		// Subtract permalink anchor text (e.g. ¶, #, §) which hasn't been stripped yet
		let permalinkText = '';
		for (const a of collectByTag(firstH2, 'a')) {
			if (isPermalinkAnchor(a)) permalinkText += a.textContent || '';
		}
		const firstH2Text = normalizeText((firstH2.textContent || '').replace(permalinkText, ''));
		const normalizedTitle = normalizeText(title);
		if (normalizedTitle && normalizedTitle === firstH2Text) {
			firstH2.remove();
		}
	}
}

/**
 * Remove permalink anchors from headings and definition terms.
 * Handles symbols (#, ¶, §, 🔗), empty links, and class-based anchors.
 */
export function removePermalinkAnchors(element: Element): void {
	const isHeadingTag = (node: Element): boolean => {
		const tag = node.tagName.toLowerCase();
		return tag === 'h1' || tag === 'h2' || tag === 'h3' ||
			tag === 'h4' || tag === 'h5' || tag === 'h6';
	};

	const hasPermalinkClass = (node: Element): boolean => {
		const className = (node.getAttribute('class') || '').toLowerCase();
		const tokens = className.split(/\s+/).filter(Boolean);
		return tokens.includes('permalink') ||
			tokens.includes('anchor-link') ||
			tokens.includes('heading-anchor');
	};

	// Explicit local recursion over childNodes: `element` itself is never a
	// candidate, and only headings that are descendants of `element` scope
	// their inner links (ancestors outside the root are ignored).
	const collect = (root: Element, inHeading: boolean): Element[] => {
		const candidates: Element[] = [];
		const childNodes = root.childNodes;
		for (let i = 0; i < childNodes.length; i++) {
			const child = childNodes[i];
			if (child && isElement(child)) {
				const childInHeading = inHeading || isHeadingTag(child);
				if (child.tagName.toLowerCase() === 'a' &&
					(hasPermalinkClass(child) || childInHeading)) {
					candidates.push(child);
				}
				candidates.push(...collect(child, childInHeading));
			}
		}
		return candidates;
	};

	collect(element, false).forEach(link => {
		if (isPermalinkAnchor(link)) {
			link.remove();
		}
	});
}

export function isPermalinkAnchor(node: Element): boolean {
	if (node.tagName.toLowerCase() !== 'a') return false;
	const href = node.getAttribute('href') || '';
	const title = (node.getAttribute('title') || '').toLowerCase();
	const className = (node.getAttribute('class') || '').toLowerCase();
	const text = (node.textContent || '').trim();

	if (href.startsWith('#')) return true;
	if (title.includes('permalink')) return true;
	const isPermalinkClass = className.includes('permalink') || className.includes('heading-anchor') || className.includes('anchor-link');
	if (isPermalinkClass) return true;
	if (/^[#¶§🔗\uFEFF]$/.test(text)) return true;

	return false;
}

function isHeadingNavElement(node: Element): boolean {
	const tag = node.tagName.toLowerCase();
	if (tag === 'button') return true;
	if (tag === 'a' && isPermalinkAnchor(node)) return true;
	if (node.classList.contains('anchor') || node.classList.contains('permalink-widget')) return true;
	if (tag === 'span' || tag === 'div') {
		// Legacy selector equivalent: any descendant `a` that is a permalink
		// anchor (self excluded), in document order via local walk.
		let hasPermalinkDescendant = false;
		walkDescendants(node, (a) => {
			if (!hasPermalinkDescendant && a.tagName.toLowerCase() === 'a' && isPermalinkAnchor(a)) {
				 hasPermalinkDescendant = true;
			}
		});
		if (hasPermalinkDescendant) return true;
	}
	return false;
}

/**
 * Module-private preorder walk over childNodes (self excluded, document
 * order). Callback return values are ignored; use a closure to short-circuit
 * if needed.
 */
function walkDescendants(root: Element, visit: (el: Element) => void): void {
	const childNodes = root.childNodes;
	for (let i = 0; i < childNodes.length; i++) {
		const child = childNodes[i];
		if (!child || !isElement(child)) continue;
		visit(child);
		walkDescendants(child, visit);
	}
}

/**
 * RFC-6201 Story C — normalize-stage trailing-heading cleanup.
 *
 * `removeTrailingHeadings` migrated verbatim from `src/standardize.ts`
 * (normalize-stage boundary migration); behavior, the bottom-to-top pass,
 * and the `removeTrailingHeadings` step ordering in normalizeContent
 * are unchanged. The debug flag is now an explicit parameter instead of
 * the legacy module-level `_debug`. The heading collection was replaced
 * with an explicit childNodes preorder traversal (root excluded), matching
 * the other RFC-6201 local-recursion migrations.
 */
export function removeTrailingHeadings(element: Element, debug: boolean = false): void {
	let removedCount = 0;

	const hasContentAfter = (el: Element): boolean => {
		// Check if there's any meaningful content after this element
		let nextContent = '';
		let sibling = el.nextSibling;

		// First check direct siblings
		while (sibling) {
			if (isTextNode(sibling)) { // TEXT_NODE
				nextContent += sibling.textContent || '';
			} else if (isElement(sibling)) { // ELEMENT_NODE
				// If we find an element sibling, check its content
				nextContent += sibling.textContent || '';
			}
			sibling = sibling.nextSibling;
		}

		// If we found meaningful content at this level, return true
		if (nextContent.trim()) {
			return true;
		}

		// If no content found at this level and we have a parent,
		// check for content after the parent
		const parent = el.parentElement;
		if (parent && parent !== element) {
			return hasContentAfter(parent);
		}

		return false;
	};

	// Explicit local recursion over childNodes: collect descendant h1-h6 of
	// `element` in document/preorder (the root itself is never a candidate),
	// then reverse into the original bottom-to-top processing order.
	const collectHeadings = (root: Element): Element[] => {
		const found: Element[] = [];
		const childNodes = root.childNodes;
		for (let i = 0; i < childNodes.length; i++) {
			const child = childNodes[i];
			if (!child || !isElement(child)) continue;
			const tag = child.tagName.toLowerCase();
			if (tag === 'h1' || tag === 'h2' || tag === 'h3' ||
				tag === 'h4' || tag === 'h5' || tag === 'h6') {
				found.push(child);
			}
			found.push(...collectHeadings(child));
		}
		return found;
	};

	// Process all headings from bottom to top
	const headings = collectHeadings(element).reverse();

	for (const heading of headings) {
		if (!hasContentAfter(heading)) {
			heading.remove();
			removedCount++;
		} else {
			// Stop processing once we find a heading with content after it
			break;
		}
	}

	if (removedCount > 0) {
		logDebug(debug, 'Removed trailing headings:', removedCount);
	}
}

export const headingRules = [
    // Simplify headings by removing internal navigation elements
	{
		selector: 'h1, h2, h3, h4, h5, h6',
		element: 'keep',
		transform: (el: Element): Element => {
			// Get document from element's owner document
			const doc = el.ownerDocument;
			if (!doc) {
				// No document available
				return el;
			}

			// DOM tagName is uppercase; linkedom preserves createElement's casing.
			const newHeading = doc.createElement(el.tagName.toLowerCase());

			// Copy allowed attributes from original heading
			Array.from(el.attributes).forEach(attr => {
				if (ALLOWED_ATTRIBUTES.has(attr.name)) {
					newHeading.setAttribute(attr.name, attr.value);
				}
			});

			// Fast path: no child elements means no nav elements to remove
			if (!el.children.length) {
				newHeading.textContent = el.textContent?.trim() || '';
				return newHeading;
			}

			// Clone the element so we can modify it without affecting the original
			const clone = el.cloneNode(true) as Element;

			// Single pass: collect navigation text and build removal list
			const navigationText = new Map<Element, string>();
			const toRemove: Element[] = [];

			// Local preorder walk over the clone's childNodes (clone itself
			// excluded), matching the legacy `querySelectorAll('*')` order.
			const toVisit: Element[] = [];
			walkDescendants(clone, (child) => {
				toVisit.push(child);
			});

			toVisit.forEach(child => {
				if (!isHeadingNavElement(child)) return;

				navigationText.set(child, child.textContent?.trim() || '');

				// If this element contains the only text content of its parent,
				// store its text to be used for the parent
				const parent = child.parentElement;
				if (parent && parent !== clone &&
					parent.textContent?.trim() === child.textContent?.trim()) {
					navigationText.set(parent, child.textContent?.trim() || '');
				}

				toRemove.push(child);
			});

			// Remove navigation elements
			toRemove.forEach(element => element.remove());

			// Get the text content after removing navigation elements
			let textContent = clone.textContent?.trim() || '';

			// If we lost all text content but had navigation text, use that instead
			if (!textContent && navigationText.size > 0) {
				textContent = Array.from(navigationText.values())[0] ?? '';
			}

			// Set the clean text content
			newHeading.textContent = textContent;

			return newHeading;
		}
	}
];
