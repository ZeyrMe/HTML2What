import { logDebug } from '../../utils';
import { transferContent, getClassName } from '../../utils/dom';

const TW_BLOCK_RE = /(?:^|\s)block(?:\s|$)/;
const DISPLAY_BLOCK_RE = /display\s*:\s*block/i;

const DATA_AS_ALLOWED = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote']);

/**
 * RFC-6201 Story C — normalize-stage span conversion.
 *
 * `convertDataAsSpans` and `convertBlockSpans` migrated verbatim from
 * `src/standardize.ts` as part of the normalize-stage boundary move.
 * Behavior and DOM operations are unchanged; this module owns the passes
 * that turn semantic span markers into real elements. The module-level
 * `_debug` flag was replaced by an explicit `debug` parameter at the move;
 * the algorithms themselves are unchanged in this move — replacing them is
 * left for later RFC-6201 work.
 */

/**
 * Convert <span data-as="<tag>"> to a real element of that tag.
 * Mintlify/MDX emits these when a logical paragraph contains block-level
 * components, to sidestep HTML's content model. Must run before attribute
 * stripping so data-as is still present.
 */
export function convertDataAsSpans(element: Element, doc: Document, debug: boolean = false): void {
	let convertedCount = 0;
	const spans = Array.from(element.querySelectorAll('span[data-as]'));
	for (const span of spans) {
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
	const spans = Array.from(element.querySelectorAll('span[class*="block"], span[style*="block"]'));
	for (const span of spans) {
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
