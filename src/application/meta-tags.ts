/**
 * Meta-tag collection (RFC-6201 Story B bounded extraction-runtime teardown;
 * the retired extraction-session shell was deleted by RFC-7201 Story C).
 *
 * Source-independent relocation of the extraction session's historical
 * `_collectMetaTags()` / `_decodeHTMLEntities()` pair: the helper receives a
 * `Document` and collects `MetaTagItem[]` entries, decoding HTML entities in
 * each tag's `content` with the shared `decodeHTMLEntities` utility semantics
 * (a temporary textarea created in the given document). It must not depend on
 * the extraction session, the stage host, the facade, extractors, or exporters.
 */

import type { MetaTagItem } from '../types';
import { decodeHTMLEntities } from '../utils/dom';

/**
 * Collect all `<meta>` tags that carry a non-empty `content` attribute,
 * preserving document order and the `name` / `property` attributes verbatim.
 * Entity decoding in `content` matches the historical session behavior.
 */
export function collectMetaTags(doc: Document): MetaTagItem[] {
	const pageMetaTags: MetaTagItem[] = [];
	doc.querySelectorAll('meta').forEach((meta) => {
		const name = meta.getAttribute('name');
		const property = meta.getAttribute('property');
		const content = meta.getAttribute('content');
		if (content) {
			pageMetaTags.push({
				name,
				property,
				content: decodeHTMLEntities(doc, content)
			});
		}
	});
	return pageMetaTags;
}
