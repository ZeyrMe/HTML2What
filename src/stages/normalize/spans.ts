import { logDebug } from '../../utils';
import { transferContent, getClassName } from '../../utils/dom';

const TW_BLOCK_RE = /(?:^|\s)block(?:\s|$)/;
const DISPLAY_BLOCK_RE = /display\s*:\s*block/i;

const DATA_AS_ALLOWED = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote']);

/**
 * RFC-6201 Story C — normalize-stage span conversion.
 *
 * `convertDataAsSpans` and `convertBlockSpans` migrated verbatim from
 * `src/standardize.ts` as part of the normalize-stage boundary move, and
 * `unwrapBareSpans` migrated verbatim in a later RFC-6201 Story C batch, and
 * `standardizeDropCaps` in a subsequent batch. Behavior and DOM operations
 * are unchanged; this module owns the passes
 * that turn semantic span markers into real elements. The module-level
 * `_debug` flag was replaced by an explicit `debug` parameter at the move.
 * RFC-6201 Story C algorithm replacement: `convertDataAsSpans` and
 * `convertBlockSpans` now collect candidates via the module-private
 * preorder `collectDescendantSpans` walk instead of `querySelectorAll`;
 * matching, transfer, counting, and debug semantics are unchanged.
 */

/**
 * Module-private candidate collector: gathers descendant <span> elements of
 * `root` in document (preorder) order via an explicit local walk. The root
 * itself is never collected, and non-element children are skipped.
 */
function collectDescendantSpans(root: Element): Element[] {
	const spans: Element[] = [];
	const visit = (node: Element): void => {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
				const childEl = child as Element;
				if (childEl.localName === 'span') {
					spans.push(childEl);
				}
				visit(childEl);
			}
		}
	};
	visit(root);
	return spans;
}

/**
 * Convert <span data-as="<tag>"> to a real element of that tag.
 * Mintlify/MDX emits these when a logical paragraph contains block-level
 * components, to sidestep HTML's content model. Must run before attribute
 * stripping so data-as is still present.
 */
export function convertDataAsSpans(element: Element, doc: Document, debug: boolean = false): void {
	let convertedCount = 0;
	for (const span of collectDescendantSpans(element)) {
		if (!span.parentNode) continue;
		const target = span.getAttribute('data-as')?.toLowerCase();
		if (!target) continue;
		if (!DATA_AS_ALLOWED.has(target)) continue;

		const replacement = doc.createElement(target);
		transferContent(span, replacement);
		span.replaceWith(replacement);
		convertedCount++;
	}
	logDebug(debug, 'Converted data-as spans:', convertedCount);
}

/**
 * Convert spans styled as block-level paragraphs to <p> elements.
 * Some sites (e.g. Grokipedia) use <span class="block ..."> with Tailwind
 * to render paragraph-like blocks. These lose structure after attribute
 * stripping and bare-span unwrapping.
 */
export function convertBlockSpans(element: Element, doc: Document, debug: boolean = false): void {
	let convertedCount = 0;
	for (const span of collectDescendantSpans(element)) {
		if (!span.parentNode) continue;

		const isBlock = TW_BLOCK_RE.test(getClassName(span)) ||
			DISPLAY_BLOCK_RE.test(span.getAttribute('style') || '');
		if (!isBlock) continue;
		if (!span.textContent?.trim()) continue;

		const p = doc.createElement('p');
		transferContent(span, p);
		span.replaceWith(p);
		convertedCount++;
	}
	logDebug(debug, 'Converted block spans to paragraphs:', convertedCount);
}

/**
 * RFC-6201 Story C — merge drop cap elements into their surrounding text.
 *
 * Migrated verbatim from `src/standardize.ts`; only the module-level `_debug`
 * flag was replaced by an explicit `debug` parameter at the move. The unwrap path uses the
 * module-private child-transfer helper below (equivalent to standardize.ts's
 * `unwrapElement`); this module must not import back from standardize.ts.
 *
 * RFC-6201 Story C algorithm replacement: matching spans are collected via an
 * explicit local preorder walk over `element`'s descendants (document order,
 * root itself excluded) instead of a global `querySelectorAll`.
 */
export function standardizeDropCaps(element: Element, debug: boolean = false): void {
	// Preorder walk over descendants only; the root itself is never collected.
	const caps: Element[] = [];
	const collect = (node: Element): void => {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
				const childEl = child as Element;
				if (childEl.localName === 'span' && childEl.getAttribute('data-caps') === 'initial') {
					caps.push(childEl);
				}
				collect(childEl);
			}
		}
	};
	collect(element);
	let count = 0;

	for (const span of caps) {
		if (!span.parentNode) continue;
		const next = span.nextElementSibling;

		if (next && next.tagName === 'SMALL') {
			const initial = span.textContent || '';
			const rest = next.textContent || '';
			const merged = span.ownerDocument.createTextNode(initial + rest);
			span.parentNode.insertBefore(merged, span);
			next.remove();
			span.remove();
		} else {
			unwrapInPlace(span);
		}
		count++;
	}

	if (count > 0) element.normalize();
	logDebug(debug, 'Standardized drop caps:', count);
}

/**
 * Private child-transfer helper, equivalent to standardize.ts's `unwrapElement`.
 * Local copy so this module never reverse-imports standardize.ts.
 */
function unwrapInPlace(el: Element): void {
	while (el.firstChild) {
		el.parentNode?.insertBefore(el.firstChild, el);
	}
	el.remove();
}

/**
 * RFC-6201 Story C — unwrap attribute-less spans in place.
 *
 * Migrated verbatim from `src/standardize.ts`; only the module-level `_debug`
 * flag was replaced by an explicit `debug` parameter at the move. Traversal is
 * a local postorder walk (descendants only, deepest first) so nested bare
 * spans collapse in a single pass without a global `querySelectorAll`, and
 * `element.normalize()` merges the adjacent text nodes left behind.
 */
export function unwrapBareSpans(element: Element, debug: boolean = false): void {
	let unwrappedCount = 0;

	// Postorder (deepest-first) over descendants only; the root itself is never
	// inspected or removed, so callers may pass an ancestor <span> safely.
	const collect = (node: Element): void => {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
				collect(child as Element);
			}
		}
		if (node.localName !== 'span') return;
		if (node.attributes.length > 0) return;
		const parent = node.parentNode;
		if (!parent) return; // detached guard

		// Replace span with its children
		while (node.firstChild) {
			parent.insertBefore(node.firstChild, node);
		}
		node.remove();
		unwrappedCount++;
	};

	for (const child of Array.from(element.childNodes)) {
		if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
			collect(child as Element);
		}
	}

	// Merge adjacent text nodes left behind in one pass
	if (unwrappedCount > 0) {
		element.normalize();
	}

	logDebug(debug, 'Unwrapped bare spans:', unwrappedCount);
}
