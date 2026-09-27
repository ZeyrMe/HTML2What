/**
 * Normalize-stage extractor-output sanitization.
 *
 * Moved verbatim from the application-layer session sanitize step into an
 * explicit, session-free function (the retired shell was deleted by
 * RFC-7201 Story C). Given the HTML string a
 * site extractor produced, it:
 *
 * 1. returns empty input unchanged,
 * 2. parses the fragment into a container in the caller's working Document,
 * 3. applies `stripUnsafeElements` (same pass used elsewhere — extractor output
 *    is untrusted and could otherwise carry event handlers or `javascript:` URLs),
 * 4. resolves relative `href`/`src`/`srcset`/`poster` URLs against the effective
 *    URL (`options.url || doc.URL`), so output is parsed and serialized once,
 * 5. applies `normalizeExtractorOutput` (the subset of normalizeContent cleanup
 *    that fits already-built markup), last so the passes above still see
 *    `href`/`src`/`srcdoc` intact and no element is dropped before its URLs
 *    are rewritten.
 *
 * This module owns only that sequence; it has no knowledge of the application
 * session, stage host, or ports.
 */

import { stripUnsafeElements } from '../../dom/strip-unsafe-elements';
import { stripUnwantedAttributes } from './attributes';
import { removeEmptyElements, stripExtraBrElements } from './cleanup';
import { resolveRelativeUrls } from './urls';
import { parseHTML, serializeHTML } from '../../utils/dom';

/**
 * Cleanup pass for HTML built by a site extractor.
 *
 * Extractor output skips normalizeContent entirely (see sanitizeExtractorHtml),
 * so without this it keeps everything the site put there: every `style`, `class`,
 * and `id` lifted along with the message body, plus the `<div><br></div>` spacers
 * rich-text composers emit for a paragraph break. A Gmail thread arrives as a stack
 * of divs each repeating the sender's font stack, every other one holding nothing
 * but a line break.
 *
 * This is the subset of normalizeContent's steps that applies to already-built
 * markup, in the same relative order. It lives here rather than at the call site so
 * that "which steps, and in what order" stays with the module that owns them.
 */
export function normalizeExtractorOutput(element: Element, debug: boolean = false): void {
	stripUnwantedAttributes(element, debug, true);
	// normalizeContent likewise skips this in debug mode, to keep the structure
	// inspectable.
	if (!debug) removeEmptyElements(element, debug);
	stripExtraBrElements(element, debug);
}

/**
 * Sanitize and normalize the HTML output of a site extractor.
 *
 * @param doc Working Document the fragment is parsed into.
 * @param html Extractor-produced HTML string.
 * @param effectiveUrl Effective page URL (`options.url || doc.URL`). Relative
 *   URLs are resolved against it (or `<base href>` inside the document).
 * @param debug Enables normalizeExtractorOutput debug logging.
 * @returns Serialized sanitized HTML; empty input is returned unchanged.
 */
export function sanitizeExtractorHtml(
	doc: Document,
	html: string,
	effectiveUrl?: string,
	debug: boolean = false
): string {
	if (!html) return html;
	const container = doc.createElement('div');
	container.appendChild(parseHTML(doc, html));
	stripUnsafeElements(container);
	resolveRelativeUrls(container, doc, effectiveUrl || doc.URL);
	normalizeExtractorOutput(container, debug);
	return serializeHTML(container);
}
