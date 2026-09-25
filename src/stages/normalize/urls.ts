/**
 * RFC-6201 Story C — normalize-stage URL resolution family.
 *
 * Resolves relative `href`, `src`, `srcset`, and `poster` URLs to absolute
 * URLs inside a DOM element, migrated verbatim from the historical
 * `ExtractionSession.resolveRelativeUrls` step into an explicit
 * injected function. Behavior is fail-closed:
 *
 * - No effective URL → no-op (nothing is rewritten).
 * - Document `<base href>` (resolved against the effective URL) is the
 *   resolution base, matching browser behavior; an invalid base href falls
 *   back to the effective URL.
 * - Escaped quoted URLs (`\"mailto:...\"` from server templates) are
 *   normalized before resolution.
 * - Fragment-only hrefs stay relative (same-document anchors).
 * - `srcset` is parsed using width/density descriptors as delimiters so URLs
 *   containing commas survive; a simple comma split is the fallback for
 *   descriptor-less srcsets.
 * - URLs the URL constructor cannot resolve are kept as their trimmed
 *   normalized form (or the original when empty).
 *
 * Module constraints:
 * - The rewrite set is collected by a stage-owned, root-scoped explicit
 *   element traversal (document order over the injected element's subtree),
 *   replacing the historical root-wide attribute selector scans
 *   (`[href]`, `[src]`, `[srcset]`, `[poster]`). No selector engines, no
 *   session/orchestrator imports.
 * - The `<base href>` lookup remains document-wide (it lives in `<head>`,
 *   outside the injected subtree) but is also collected by an explicit
 *   pre-order element walk instead of a `base[href]` selector lookup.
 */

/**
 * Resolve relative URLs to absolute within a DOM element.
 *
 * @param element Root element whose subtree is rewritten in place. Like the
 *   historical descendant-only attribute selector scans, the root element
 *   itself is not examined — only its descendants.
 * @param doc Document used to look up `<base href>` (document-wide, since the
 *   base lives in `<head>` outside the subtree, matching the historical
 *   behavior).
 * @param effectiveUrl Effective page URL (`options.url || doc.URL`). When
 *   empty the call is a no-op.
 */
export function resolveRelativeUrls(element: Element, doc: Document, effectiveUrl: string | null | undefined): void {
	const docUrl = effectiveUrl || doc.URL;
	if (!docUrl) return;

	// Respect <base href> for relative URL resolution, matching browser
	// behavior. Collected by an explicit pre-order walk of the document tree
	// (first `base` carrying an `href` attribute in document order), replacing
	// the historical `base[href]` selector lookup on the document.
	let baseUrl = docUrl;
	const baseEl = findFirstBaseElement(doc);
	if (baseEl) {
		const baseHref = baseEl.getAttribute('href');
		if (baseHref) {
			try {
				baseUrl = new URL(baseHref, docUrl).href;
			} catch {
				// Invalid base href, fall back to document URL
			}
		}
	}

	const resolve = (url: string): string => {
		// Some pages ship escaped quoted hrefs like \"mailto:...\" in server templates.
		// Normalize these before URL resolution.
		const normalized = url
			.trim()
			.replace(/^\\?["']+/, '')
			.replace(/\\?["']+$/, '');
		// Fragment-only hrefs reference anchors within the same document — keep them relative.
		if (normalized.startsWith('#')) return normalized;
		try {
			return new URL(normalized, baseUrl).href;
		} catch {
			return normalized || url;
		}
	};

	const resolveSrcset = (srcset: string): string => {
		// Parse srcset using width/density descriptors as delimiters,
		// not commas — URLs may contain commas (e.g. CDN transform params)
		const entryPattern = /(.+?)\s+(\d+(?:\.\d+)?[wx])/g;
		const entries: string[] = [];
		let match;
		let lastIdx = 0;

		while ((match = entryPattern.exec(srcset)) !== null) {
			const rawUrl = match[1];
			const descriptor = match[2];
			if (!rawUrl || !descriptor) continue;
			let url = rawUrl.trim();
			if (lastIdx > 0) {
				url = url.replace(/^,\s*/, '');
			}
			lastIdx = entryPattern.lastIndex;
			entries.push(`${resolve(url)} ${descriptor}`);
		}

		if (entries.length > 0) return entries.join(', ');
		// Fallback: simple comma split for srcsets without descriptors
		return srcset.split(',').map(entry => {
			const parts = entry.trim().split(/\s+/);
			if (parts[0]) parts[0] = resolve(parts[0]);
			return parts.join(' ');
		}).join(', ');
	};

	const processElement = (el: Element): void => {
		// Per-element rewrite order matches the historical family order
		// (all hrefs, then srcs, then srcsets, then posters); since `resolve`
		// is pure and each attribute is independent, the results are
		// identical.
		const href = el.getAttribute('href');
		if (href) el.setAttribute('href', resolve(href));
		const src = el.getAttribute('src');
		if (src) el.setAttribute('src', resolve(src));
		const srcset = el.getAttribute('srcset');
		if (srcset) el.setAttribute('srcset', resolveSrcset(srcset));
		const poster = el.getAttribute('poster');
		if (poster) el.setAttribute('poster', resolve(poster));
	};

	// Root-scoped explicit traversal over the injected element's own subtree
	// (the root element itself is not examined, matching the historical
	// descendant-only attribute selector scans). Replaces the previous
	// root-wide selector scans for href/src/srcset/poster.
	const walk = (node: Element): void => {
		for (const child of Array.from(node.children)) {
			processElement(child);
			walk(child);
		}
	};
	walk(element);
}

/**
 * First `base` element carrying an `href` attribute in document order, or
 * null. Explicit pre-order walk replacing the historical `base[href]`
 * selector lookup on the document.
 */
function findFirstBaseElement(doc: Document): Element | null {
	const root = doc.documentElement;
	if (!root) return null;
	const walk = (node: Element): Element | null => {
		for (const child of Array.from(node.children)) {
			if (child.tagName.toLowerCase() === 'base' && child.hasAttribute('href')) {
				return child;
			}
			const found = walk(child);
			if (found) return found;
		}
		return null;
	};
	return walk(root);
}
