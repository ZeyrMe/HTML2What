/**
 * RFC-6201 Story C — selector-based clutter removal, filter-stage owned.
 *
 * Moved verbatim from `src/removals/selectors.ts` (deleted, no forwarder).
 * The filter port wires canonical inputs only: same step key, option gates
 * (removeExactSelectors / removePartialSelectors), profile order and
 * diagnostics. Dependencies point inward to shared constants/utils only.
 */
import {
	EXACT_SELECTORS_JOINED,
	HIDDEN_EXACT_SELECTOR,
	HIDDEN_EXACT_SKIP_SELECTOR,
	PARTIAL_SELECTORS,
	PARTIAL_SELECTORS_REGEX,
	PARTIAL_SELECTORS_ANCHORED_REGEX,
	TEST_ATTRIBUTES_SELECTOR,
	FOOTNOTE_LIST_SELECTORS
} from '../../constants';
import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';
import { logDebug } from '../../utils';
import { getClassName, hasResponsiveShowClass } from '../../utils/dom';

export function removeBySelector(doc: Document, debug: boolean, removeExact: boolean = true, removePartial: boolean = true, mainContent?: Element | null, sink?: RemovalDiagnosticsSink, skipHiddenExactSelectors: boolean = false) {
	const startTime = Date.now();
	let exactSelectorCount = 0;
	let partialSelectorCount = 0;

	// Track all elements to be removed, with their match type
	const elementsToRemove = new Map<Element, { type: 'exact' | 'partial'; selector?: string }>();

	// First collect elements matching exact selectors
	// (RFC-6201 Story C: candidate collection uses local childNodes DFS and
	// parent-chain walks instead of document/mainContent selector scans.)
	const matchesSelector = (node: Node, selector: string): boolean =>
		node.nodeType === 1 && (node as Element).matches(selector);

	// Document-order DFS over a root's subtree (root itself excluded),
	// collecting elements matching `selector`.
	const collectLocalMatches = (root: Node, selector: string): Element[] => {
		const found: Element[] = [];
		const walk = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (matchesSelector(child, selector)) {
					found.push(child as Element);
				}
				walk(child);
			}
		};
		walk(root);
		return found;
	};

	// Self-or-ancestor walk (closest semantics): checks el itself, then ancestors.
	const hasSelfOrAncestorMatching = (el: Element, selector: string): boolean => {
		for (let node: Node | null = el; node; node = node.parentNode) {
			if (matchesSelector(node, selector)) {
					return true;
			}
		}
		return false;
	};

	// Descendant guard for `pre`: any `pre` descendant indicating a code subtree.
	const hasPreDescendant = (el: Element): boolean => {
		const walk = (node: Node): boolean => {
			for (const child of Array.from(node.childNodes)) {
				if (child.nodeType === 1) {
					const childEl = child as Element;
					if (childEl.tagName === 'PRE' || walk(childEl)) {
						return true;
					}
				}
			}
			return false;
		};
		return walk(el);
	};

	// Any descendant matching `selector` (querySelector semantics, local walk).
	const hasDescendantMatching = (el: Element, selector: string): boolean => {
		const walk = (node: Node): boolean => {
			for (const child of node.childNodes) {
				if (matchesSelector(child, selector) || walk(child)) {
					return true;
				}
			}
			return false;
		};
		return walk(el);
	};

	// Collect all descendants matching `selector` in document order (local walk).
	const collectDescendantMatches = (el: Element, selector: string): Element[] => {
		const found: Element[] = [];
		const walk = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (matchesSelector(child, selector)) {
					found.push(child as Element);
				}
				walk(child);
			}
		};
		walk(el);
		return found;
	};

	if (removeExact) {
		const exactElements = collectLocalMatches(doc, `${EXACT_SELECTORS_JOINED},form,fieldset`);
		exactElements.forEach(el => {
			if (el?.parentNode) {
				// Forms may own an article or a whole forum thread. Keep independent
				// content, but do not mistake field labels/help text for an article.
				// Other exact signals (hidden, advert, etc.) still take precedence.
				if (el.matches('form,fieldset') && !el.matches(EXACT_SELECTORS_JOINED)) {
					const controls = collectDescendantMatches(el, 'input:not([type="hidden"]),select,textarea');
					const paragraphs = collectDescendantMatches(el, 'p:not(:has(input,select,textarea,label))')
						.filter(p => p.textContent?.trim());
					const contentBlocks = collectDescendantMatches(el, 'article,blockquote,pre,table:not(:has(input,select,textarea))');
					if (contentBlocks.some(block => block.textContent?.trim()) ||
						paragraphs.length > 1 && controls.length === 0) return;
				}
				if (skipHiddenExactSelectors) {
					const role = (el.getAttribute('role') || '').toLowerCase();
					if (
						el.matches(HIDDEN_EXACT_SELECTOR) ||
						(hasSelfOrAncestorMatching(el, HIDDEN_EXACT_SKIP_SELECTOR) && role === 'dialog')
					) {
						return;
					}
				}
				// Skip elements inside code blocks (e.g. syntax highlighting spans)
				if (hasSelfOrAncestorMatching(el, 'pre, code')) {
					return;
				}
				// Skip elements with responsive show classes (e.g. "hidden sm:flex")
				if (el.matches(HIDDEN_EXACT_SELECTOR) && hasResponsiveShowClass(getClassName(el))) {
					return;
				}
				elementsToRemove.set(el, { type: 'exact' });
				exactSelectorCount++;
			}
		});
	}

	if (removePartial) {
		// Pre-compile individual regexes for debug pattern identification only
		const individualRegexes = debug
			? PARTIAL_SELECTORS.map(p => ({ pattern: p, regex: new RegExp(p, 'i'), anchored: new RegExp('^(?:' + p + ')$', 'i') }))
			: null;

		// Collect from both doc and mainContent subtrees via local DFS because
		// linkedom's document-level scans can miss elements after prior DOM
		// mutations, and mainContent may be detached from the document.
		const docElements = collectLocalMatches(doc, TEST_ATTRIBUTES_SELECTOR);
		const mainElements = mainContent ? collectLocalMatches(mainContent, TEST_ATTRIBUTES_SELECTOR) : [];
		const allElements = new Set<Element>([...docElements, ...mainElements]);

		// Process elements for partial matches
		allElements.forEach(el => {
			// Skip if already marked for removal
			if (elementsToRemove.has(el)) {
				return;
			}

			// Skip elements inside defuddle extractor output (e.g. comment trees)
			if (hasSelfOrAncestorMatching(el, '[data-defuddle]')) {
				return;
			}

			// Skip code elements and elements containing code blocks
			// where class names indicate language/syntax, not page structure
			const tag = el.tagName;
			if (tag === 'CODE' || tag === 'PRE' || hasPreDescendant(el) || hasSelfOrAncestorMatching(el, 'code, pre')) {
				return;
			}

			// Get all relevant attributes and combine into a single string
			// (Hardcoded to match TEST_ATTRIBUTES in constants.ts — avoids array allocation per element)
			// For headings, only check class — IDs are auto-slugs and data-testid
			// values (e.g. "article-header") cause false positives.
			const isHeading = /^H[1-6]$/.test(tag);
			let attrs = (isHeading
				? getClassName(el)
				: getClassName(el) + ' ' +
					(el.getAttribute('data-component') || '') + ' ' +
					(el.getAttribute('data-test') || '') + ' ' +
					(el.getAttribute('data-testid') || '') + ' ' +
					(el.getAttribute('data-test-id') || '') + ' ' +
					(el.getAttribute('data-qa') || '') + ' ' +
					(el.getAttribute('data-cy') || '')
			).toLowerCase();

			// The id is matched separately. A delimited id (e.g. "feedback-form") is
			// substring-matched like the other attributes, but a delimiter-less id is
			// usually a content anchor concatenated from heading words (e.g.
			// "theroleofthings", "loopsandfeedback") — substring matching would wrongly
			// strip it (hitting 'hero'/'feedback'), so it must equal a selector token
			// outright. Headings skip id entirely (they carry auto-generated slugs).
			let id = isHeading ? '' : (el.id || '').toLowerCase();

			// Some publishers put the complete article inside article-header.
			// Ignore only that ambiguous token when the wrapper holds prose;
			// other removal signals (advert, related, etc.) still apply.
			if (/article(?:[-_]{0,2})header/.test(attrs + ' ' + id) && hasDescendantMatching(el, 'p + p')) {
				attrs = attrs.replace(/article(?:[-_]{0,2})header/g, '');
				id = id.replace(/article(?:[-_]{0,2})header/g, '');
			}

			// Skip if nothing to check
			const hasAttrs = attrs.trim() !== '';
			if (!hasAttrs && !id) {
				return;
			}

			// Check for partial match using single regex test
			const attrsMatch = hasAttrs && PARTIAL_SELECTORS_REGEX.test(attrs);
			const idHasDelimiter = id ? /[\s_\-:.]/.test(id) : false;
			const idMatch = id
				? (idHasDelimiter ? PARTIAL_SELECTORS_REGEX.test(id) : PARTIAL_SELECTORS_ANCHORED_REGEX.test(id))
				: false;
			if (attrsMatch || idMatch) {
				// Substring match when it came from attrs or a delimited id;
				// otherwise the id matched a whole selector token (anchored).
				const useSubstring = attrsMatch || idHasDelimiter;
				const matchString = attrsMatch ? attrs : id;
				const matchedPattern = individualRegexes
					? individualRegexes.find(r => (useSubstring ? r.regex : r.anchored).test(matchString))?.pattern
					: undefined;
				elementsToRemove.set(el, { type: 'partial', selector: matchedPattern });
				partialSelectorCount++;
			}
		});
	}

	// Remove all collected elements in a single pass
	// Skip elements that are ancestors of mainContent to avoid disconnecting it
	// Skip footnote list containers, their parents, and immediate children
	// Skip anchor links inside headings - the heading transform handles these
	elementsToRemove.forEach(({ type, selector }, el) => {
		if (mainContent && el.contains(mainContent)) {
			return;
		}
		if (el.tagName === 'A' && hasSelfOrAncestorMatching(el, 'h1, h2, h3, h4, h5, h6')) {
			return;
		}
		try {
			if (el.matches(FOOTNOTE_LIST_SELECTORS) || hasDescendantMatching(el, FOOTNOTE_LIST_SELECTORS)) {
				return;
			}
			// Protect immediate children of footnote containers (e.g. wikidot div.footnote-footer)
			const parent = el.parentElement;
			if (parent && parent.matches(FOOTNOTE_LIST_SELECTORS)) {
				return;
			}
			// Protect footnote backref links generated by standardizeFootnotes
			if (el.classList?.contains('footnote-backref') && hasSelfOrAncestorMatching(el, '#footnotes')) {
				return;
			}
		} catch (e) {}
		// Buttons that contain media (e.g. Bloomberg image zoom overlays) —
		// extract only the media, discard the button and its non-media children
		// (SVG icons, overlay text) to avoid leaking UI chrome.
		if (el.tagName === 'BUTTON' && hasDescendantMatching(el, 'img, picture, video')) {
			const parent = el.parentElement;
			if (parent) {
				for (const media of collectDescendantMatches(el, 'img, picture, video')) {
					parent.insertBefore(media, el);
				}
				el.remove();
			}
			return;
		}
		// Unwrap buttons in inline context to preserve text (e.g. LeetCode tooltip terms)
		if (el.tagName === 'BUTTON' && hasSelfOrAncestorMatching(el, 'p, li, td, th, span, h1, h2, h3, h4, h5, h6')) {
			el.replaceWith(...Array.from(el.childNodes));
			return;
		}
		sink?.record(el, {
			step: 'removeBySelector',
			selector: type === 'exact' ? 'exact' : selector,
			reason: type === 'exact' ? 'exact selector match' : `partial match: ${selector}`
		});
		el.remove();
	});

	const endTime = Date.now();
	logDebug(debug, 'Removed clutter elements:', {
		exactSelectors: exactSelectorCount,
		partialSelectors: partialSelectorCount,
		total: elementsToRemove.size,
		processingTime: `${(endTime - startTime).toFixed(2)}ms`
	});
}
