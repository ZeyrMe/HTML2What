/**
 * RFC-2301 Story B — Legacy markdown exporter adapter.
 *
 * Thin adapter over the existing `createMarkdownContent` renderer. Callers
 * hand over already-normalized HTML (see `createNormalizedHtml`) plus export
 * options only: no page `Document`, page URL, site rules, find/filter results,
 * or source adapters cross this boundary.
 *
 * Module constraints:
 * - May depend on `markdown` (the wrapped renderer) and `contracts` only —
 *   never on dom/sources/rules/stages.
 * - Byte-for-byte behavior of the legacy renderer is preserved for code, math,
 *   tables, links, images, footnotes, callouts, and unknown-element fallback.
 * - P2 transition: the base URL passed to the legacy renderer is empty because
 *   normalized HTML is expected to carry absolute URLs already, resolved by
 *   the upstream pipeline before the export boundary.
 * - Stateless class: no mutable instance or module state, so concurrent
 *   export calls cannot interfere.
 */

import { createMarkdownContent } from '../markdown';
import {
	DEFAULT_EXPORT_OPTIONS,
	createExporterResult,
	type Exporter,
	type ExportOptions,
	type ExporterResult,
	type NormalizedHtml
} from './contracts';

/** Media type of every output produced by the legacy markdown flavor. */
export const LEGACY_MARKDOWN_MEDIA_TYPE = 'text/markdown';

/**
 * Wraps the legacy `createMarkdownContent` renderer behind the exporter port.
 * The only input is normalized HTML; the legacy flavor always emits
 * `text/markdown` with an empty (frozen) diagnostics list, because the legacy
 * renderer never reports diagnostics — unknown elements take their defined
 * inline fallback instead of being counted.
 */
export class LegacyMarkdownExporter implements Exporter<NormalizedHtml, ExporterResult> {
	export(html: NormalizedHtml, options?: ExportOptions): ExporterResult {
		const flavor = options?.flavor ?? DEFAULT_EXPORT_OPTIONS.flavor;
		if (flavor !== 'legacy-markdown') {
			throw new RangeError(`LegacyMarkdownExporter: unsupported export flavor '${String(flavor)}'`);
		}

		// `includeFrontmatter` is accepted but intentionally not applied by the
		// legacy flavor in P2: frontmatter composition from computed metadata
		// stays at the caller boundary (RFC-2301), so it cannot alter the
		// legacy body output.

		// P2 transition: empty base URL — normalized HTML should already hold
		// absolute URLs resolved upstream.
		const output = createMarkdownContent(html, '');

		return createExporterResult({
			output,
			mediaType: LEGACY_MARKDOWN_MEDIA_TYPE
		});
	}
}
