/**
 * RFC-6201 Story C — export-stage sanitize/serialize boundary.
 *
 * Owns the final-content sanitization and serialization gate that
 * historically ran inline in the export stage adapter
 * (historically in the deleted ports module): strip dangerous elements and URI attributes from
 * the output tree, then serialize — but never serialize a root that is
 * itself unsafe, even after neutralization. Moved verbatim — same DOM
 * operations, same fail-closed gate, same output — so the only change is
 * ownership: the export adapter wires the canonical `CanonicalStageExport`
 * contract and delegates the sanitize/serialize sequence here.
 *
 * Module constraints:
 * - Depends only on the shared DOM-facing sanitization traversal
 *   (`src/dom/strip-unsafe-elements.ts`, whose semantic policy lives in the
 *   DOM-free `src/profile/security/url-policy.ts`); no session, orchestrator,
 *   application, extractor, or exporter imports.
 * - Safe to mutate: the caller passes the clone-owned content element, not
 *   the live document.
 */

import { stripUnsafeElements } from '../../dom/strip-unsafe-elements';

/**
 * Sanitize the final output tree and serialize it to HTML.
 *
 * Returns the empty string when the supplied root is itself an unsafe
 * element (script, style, template, …): the root is neutralized and the
 * caller must not serialize it. Fail-closed — there is no path that
 * serializes an unsafe root.
 */
export function sanitizeStageContent(mainContent: HTMLElement | null): string {
	// Fail-closed: a null root (some DOM parsers drop invalid elements
	// like a stray <frame> before the export stage runs) must serialize to
	// the empty string, never dereference the caller's root reference.
	if (!mainContent) return '';

	// Strip dangerous elements and URI attributes from the final output.
	// Runs unconditionally — the pipeline steps above are all optional, so
	// this is the only guaranteed sanitization boundary on this path.
	const unsafeContentRoot = stripUnsafeElements(mainContent);

	// Never serialize an unsafe root, even after neutralization.
	return unsafeContentRoot ? '' : mainContent.outerHTML;
}
