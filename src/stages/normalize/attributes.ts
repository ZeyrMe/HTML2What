import { ALLOWED_ATTRIBUTES, ALLOWED_ATTRIBUTES_DEBUG } from '../../constants';
import { isSVGElement, logDebug } from '../../utils';
import { isExtractorClass } from '../../utils/comments';

/**
 * RFC-6201 Story C — normalize-stage attribute stripping.
 *
 * `stripUnwantedAttributes` (with its sole helper `filterExtractorClasses`)
 * migrated from `src/standardize.ts` as part of the normalize-stage boundary
 * move and has since been replaced with an explicit local recursive traversal
 * (`processElement`), so it no longer relies on the legacy traversal. The
 * attribute whitelist behavior is preserved: this strips attributes that carry
 * no meaning once the page's CSS is gone. The module-level `_debug` flag was
 * replaced by an explicit `debug` parameter.
 */

// Keep the extractor's own class tokens and drop the page's. Returns the new
// attribute value, or '' when nothing survives.
function filterExtractorClasses(value: string): string {
	return value.split(/\s+/).filter(isExtractorClass).join(' ');
}

/**
 * Strip attributes that carry no meaning once the page's CSS is gone.
 *
 * @param extractorOutput - Set for HTML built by a site extractor, which keeps
 * only the classes the extractor itself emits (see isExtractorClass).
 */
export function stripUnwantedAttributes(element: Element, debug: boolean, extractorOutput: boolean = false): void {
	let attributeCount = 0;

	const processElement = (el: Element) => {
		// SVG elements: preserve all rendering attributes but strip class
		// (CSS is no longer available, so classes serve no purpose)
		if (isSVGElement(el)) {
			if (!debug && el.hasAttribute('class')) {
				el.removeAttribute('class');
				attributeCount++;
			}
			return;
		}

		const attributes = Array.from(el.attributes);
		const tag = el.tagName.toLowerCase();

		attributes.forEach(attr => {
			const attrName = attr.name.toLowerCase();
			const attrValue = attr.value;

			// Special cases for preserving specific attributes
			if (
				// Preserve footnote IDs
				(attrName === 'id' && (
					attrValue.startsWith('fnref:') || // Footnote reference
					attrValue.startsWith('fn:') || // Footnote content
					attrValue === 'footnotes' // Footnotes container
				)) ||
				// Preserve code block language classes, footnote backref class, and callout classes
				(attrName === 'class' && (
					(tag === 'code' && attrValue.startsWith('language-')) ||
					attrValue === 'footnote-backref' ||
					/^callout(?:-|$)/.test(attrValue)
				)) ||
				// Marks the extractor output wrapper (emitted by buildContentHtml).
				(extractorOutput && attrName === 'data-defuddle')
			) {
				return;
			}

			// Extractor markup classes survive. The page-authored classes sitting
			// next to them in the same attribute do not. Skipped in debug mode,
			// which keeps every class so the structure stays inspectable.
			if (extractorOutput && !debug && attrName === 'class') {
				const kept = filterExtractorClasses(attrValue);
				if (kept) {
					if (kept !== attrValue) {
						el.setAttribute('class', kept);
						attributeCount++;
					}
					return;
				}
			}

			// In debug mode, allow debug attributes and data- attributes
			if (debug) {
				if (!ALLOWED_ATTRIBUTES.has(attrName) &&
					!ALLOWED_ATTRIBUTES_DEBUG.has(attrName) &&
					!attrName.startsWith('data-')) {
					el.removeAttribute(attr.name);
					attributeCount++;
				}
			} else {
				// In normal mode, only allow standard attributes
				if (!ALLOWED_ATTRIBUTES.has(attrName)) {
					el.removeAttribute(attr.name);
					attributeCount++;
				}
			}
		});
	};

	// Depth-first, document-order traversal of the subtree: the element
	// itself first, then its children recursively. Replaces the previous
	// whole-tree `parent.querySelectorAll('*')` scan with a local recursive
	// walk over the element's own subtree.
	const walkElements = (el: Element): void => {
		processElement(el);
		for (let i = 0; i < el.children.length; i++) {
		const child = el.children[i];
		if (child) {
			walkElements(child);
		}
		}
	};

	walkElements(element);

	logDebug(debug, 'Stripped attributes:', attributeCount);
}
