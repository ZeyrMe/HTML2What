/**
 * RFC-6201 Story C — hidden-element removal, filter-stage owned.
 *
 * Replaced the legacy `src/removals/hidden.ts` implementation (deleted, no
 * forwarder) with a filter-stage-owned local tree walk. The port wires only
 * canonical inputs: the same step key, gate and diagnostics. Dependencies
 * point inward to shared utils/diagnostics only.
 */
import type { RemovalDiagnosticsSink } from '../../diagnostics/removal-sink';
import { hasBrowserLayout, logDebug } from '../../utils';
import { hasResponsiveShowClass } from '../../utils/dom';

export function removeHiddenElements(doc: Document, debug: boolean, sink?: RemovalDiagnosticsSink) {
	let count = 0;
	const elementsToRemove = new Map<Element, string>();

	// Check inline styles and CSS class-based hidden patterns.
	const hiddenStylePattern = /(?:^|;\s*)(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0)(?:\s*;|\s*$)/i;

	// Only use getComputedStyle in browser environments where it's meaningful.
	// In JSDOM/linkedom without stylesheets, it's extremely slow and unreliable.
	const defaultView = doc.defaultView;
	const canMeasureLayout = hasBrowserLayout(doc);

	// One explicit tree walk: collect elements in document order (preorder)
	// and, bottom-up, mark whether each element contains a math marker
	// (math tag, data-mathml attribute, or katex-mathml class) in its subtree.
	// Mirrors the legacy `querySelector('math, [data-mathml], .katex-mathml')`
	// semantics: an element is protected when a *descendant* matches, or when
	// the element itself is a math tag (the old query never matched self).
	// Marker detection defers to the DOM backend's own CSS class-token
	// selector semantics instead of re-implementing tokenization.
	const mathMarkerSelector = 'math, [data-mathml], .katex-mathml';
	const isMathMarker = (element: Element): boolean =>
		element.matches(mathMarkerSelector);

	// Iterative walk (no recursion): collect elements in document order
	// (preorder) using an explicit stack, then sweep bottom-up (reverse
	// document order) propagating `subtreeHasMarker` from child to parent.
	const elements: Element[] = [];
	const stack: Element[] = [...doc.children].reverse();
	while (stack.length > 0) {
		const element = stack.pop() as Element;
		elements.push(element);
		for (let i = element.children.length - 1; i >= 0; i--) {
			stack.push(element.children[i] as Element);
		}
	}

	const subtreeHasMarker = new Map<Element, boolean>();
	const protectedFromRemoval = new Set<Element>();
	for (let i = elements.length - 1; i >= 0; i--) {
		const element = elements[i];
		if (!element) continue;
		const selfHasMarker = isMathMarker(element);
		const subtreeFlag = subtreeHasMarker.get(element) ?? false;
		const parent = element.parentElement;
		if (parent) {
			if (selfHasMarker || subtreeFlag) subtreeHasMarker.set(parent, true);
		}
		// Protected when a *strict descendant* carries a marker, or when the
		// element itself is a math tag (legacy query never matched self).
		if (subtreeFlag || element.tagName.toLowerCase() === 'math') {
			protectedFromRemoval.add(element);
		}
	}

	for (const element of elements) {
		if (protectedFromRemoval.has(element)) continue;

		// Check inline style for hidden patterns
		const style = element.getAttribute('style');
		if (style && hiddenStylePattern.test(style)) {
			const reason = style.includes('display') ? 'display:none' :
				style.includes('visibility') ? 'visibility:hidden' : 'opacity:0';
			elementsToRemove.set(element, reason);
			count++;
			continue;
		}

		// Use getComputedStyle only in real browser environments
		if (canMeasureLayout && defaultView) {
			try {
				const computedStyle = defaultView.getComputedStyle(element);
				let reason = '';
				if (computedStyle.display === 'none') reason = 'display:none';
				else if (computedStyle.visibility === 'hidden') reason = 'visibility:hidden';
				else if (computedStyle.opacity === '0') reason = 'opacity:0';
				if (reason) {
					elementsToRemove.set(element, reason);
					count++;
					continue;
				}
			} catch (e) {}
		}

		// Detect CSS framework hidden utilities (e.g. Tailwind's "hidden",
		// "sm:hidden", "not-machine:hidden")
		const className = element.getAttribute('class') || '';
		if (className) {
			const tokens = className.split(/\s+/);
			if (hasResponsiveShowClass(className)) continue;

			for (const token of tokens) {
				// Match exact "hidden"/"invisible" and variant prefixes like
				// "sm:hidden", "lg:invisible". Skip Tailwind arbitrary variants
				// containing "[" (e.g. "[&_.class]:hidden", "group-[.state]:hidden")
				// — those are conditional state selectors, not unconditional hiding.
				const isExact = token === 'hidden' || token === 'invisible';
				const isVariant = !token.includes('[') &&
					(token.endsWith(':hidden') || token.endsWith(':invisible'));

				if (isExact || isVariant) {
					elementsToRemove.set(element, `class:${token}`);
					count++;
					break;
				}
			}
		}
	}

	// Batch remove all hidden elements
	elementsToRemove.forEach((reason, el) => {
		sink?.record(el, { step: 'removeHiddenElements', reason });
		el.remove();
	});
	logDebug(debug, 'Removed hidden elements:', count);
}
