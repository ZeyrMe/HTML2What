/**
 * Normalize-stage extractor-output sanitization.
 *
 * Migrated verbatim from the historical application-layer extraction-session
 * sanitize step into an explicit, session-free function. Given the HTML string a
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
import { normalizeExtractorOutput } from './pipeline';
import { resolveRelativeUrls } from './urls';
import { parseHTML, serializeHTML } from '../../utils/dom';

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
