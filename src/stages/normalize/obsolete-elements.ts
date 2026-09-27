/**
 * Normalize stage — obsolete-element removal.
 *
 * Contract:
 * - Removes plugin/applet embeds (`object`, `embed`, `applet`) — elements
 *   with no lossless representation in any exporter format — together with
 *   their fallback subtrees.
 * - Traversal is root-scoped and local: only the injected normalize-stage
 *   root and its descendants are visited, via explicit child recursion.
 *   The root element itself is never removed. Tag matching is
 *   case-insensitive. Non-element nodes are skipped.
 * - Imports nothing; no session, orchestrator, exporter, or DOM-library
 *   dependency. Fail-closed: unknown structures are left untouched.
 */

/**
 * Remove obsolete embed elements (`object`, `embed`, `applet`) from the
 * normalized content subtree.
 */
export function removeObsoleteElements(element: Element): void {
	const walk = (node: Element): void => {
		for (const child of Array.from(node.childNodes)) {
			if (child.nodeType !== 1 /* element */) continue;
			const childElement: Element = child as Element;
			const tag = childElement.tagName.toLowerCase();
			if (tag === 'object' || tag === 'embed' || tag === 'applet') {
				childElement.remove();
			} else {
				walk(childElement);
			}
		}
	};
	walk(element);
}
