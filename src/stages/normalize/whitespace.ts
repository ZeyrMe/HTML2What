import { isElement, isTextNode, isSVGElement } from '../../utils';

/**
 * RFC-6201 Story C — normalize-stage whitespace standardization.
 *
 * `standardizeSpaces` migrated verbatim from `src/standardize.ts` as part
 * of the normalize-stage boundary move. Behavior and DOM operations are
 * unchanged; this module owns the pass that replaces non-breaking spaces
 * with regular spaces in text nodes, skipping pre, code, and SVG
 * subtrees. The algorithm itself is unchanged in this move; replacing it
 * is left for later RFC-6201 work.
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
