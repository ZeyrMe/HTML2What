/**
 * RFC-6201 — fallback body serialization.
 *
 * Serializes the working document's `<body>` for the raw-body fallback and
 * error paths (no extraction content found / pipeline threw). Sanitizes a
 * CLONE so the live working document is never mutated — stripping elements
 * from the live page (e.g. its `<style>` blocks) would destroy its layout.
 * The normal extraction pipeline already removes script/style/etc. via
 * EXACT_SELECTORS, so only these raw-body paths need to sanitize here.
 *
 * Independent of any extraction runtime shell and StageHost: DOM access goes through
 * the shared DOM utilities only.
 */

import { parseHTML, serializeHTML } from '../../utils/dom';
import { stripUnsafeElements } from '../../dom/strip-unsafe-elements';
import { resolveRelativeUrls } from './urls';

/**
 * Serialize the sanitized body of `doc` for the fallback/error paths.
 *
 * Behavior:
 * 1. No body → empty string.
 * 2. Clone the body (the live document is never mutated).
 * 3. Apply `stripUnsafeElements` to the clone.
 * 4. Serialize, then resolve relative href/src/srcset/poster URLs against
 *    `effectiveUrl` (falling back to `doc.URL`); no-op when neither exists.
 */
export function serializeFallbackBody(doc: Document, effectiveUrl?: string): string {
	if (!doc.body) return '';
	const safeBody = doc.body.cloneNode(true) as HTMLElement;
	stripUnsafeElements(safeBody);

	const baseUrl = effectiveUrl || doc.URL;
	if (!baseUrl) return serializeHTML(safeBody);

	const container = doc.createElement('div');
	container.appendChild(parseHTML(doc, serializeHTML(safeBody)));
	resolveRelativeUrls(container, doc, baseUrl);
	return serializeHTML(container);
}
