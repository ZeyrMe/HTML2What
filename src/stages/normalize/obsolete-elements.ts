/**
 * RFC-6201 Story C — normalize-stage obsolete-element removal.
 *
 * `removeObsoleteElements` migrated verbatim from the inline step of the
 * normalize orchestration sequence (`src/stages/normalize/stage.ts` —
 * `normalizeContent`):
 * remove plugin/applet embeds (`object`, `embed`, `applet`) that have no
 * lossless representation in any exporter format. The selector, DOM
 * operation, and call timing are unchanged — only the module ownership
 * moved; there is no compatibility alias and no second implementation.
 *
 * Module constraints:
 * - Depends on nothing outside the language surface; no session,
 *   orchestrator, application, exporter, or concrete DOM import.
 * - The element is always the injected normalize-stage root.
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
