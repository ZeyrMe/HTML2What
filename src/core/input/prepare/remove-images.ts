/**
 * RFC-6201 Story D batch — input-preparation image removal.
 *
 * `removeImages` migrated verbatim from the extraction session's private
 * `removeImages` host helper. Behavior is unchanged: when the
 * `removeImages` option is set, every `<img>` element is removed from the
 * working document (in document order) before any attempt runs. Other
 * embedded media (`<video>`, `<svg>`, …) are untouched, and the caller's
 * source document is never passed here.
 *
 * Module constraints:
 * - No concrete DOM imports and no host globals; the document is the
 *   injected parameter.
 * - Pure DOM-injected strategy: no options, no logging, no diagnostics.
 */

/**
 * Remove every `<img>` element from `doc` (getElementsByTagName order).
 * The live list is snapshotted before mutation, so removals during the
 * iteration cannot skip elements.
 */
export function removeImages(doc: Document): void {
	const images = doc.getElementsByTagName('img');
	Array.from(images).forEach((image) => {
		image.remove();
	});
}
