/**
 * Normalize-stage URL resolution family.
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
 */

/**
 * Resolve relative URLs to absolute within a DOM element.
 *
 * @param element Root element whose subtree is rewritten in place.
 * @param doc Document used to look up `<base href>` (queried from the whole
 *   document, not just the subtree, matching the historical behavior).
 * @param effectiveUrl Effective page URL (`options.url || doc.URL`). When
 *   empty the call is a no-op.
 */
export function resolveRelativeUrls(element: Element, doc: Document, effectiveUrl: string | null | undefined): void {
	const docUrl = effectiveUrl || doc.URL;
	if (!docUrl) return;

	// Respect <base href> for relative URL resolution, matching browser behavior
	let baseUrl = docUrl;
	const baseEl = doc.querySelector('base[href]');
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

	element.querySelectorAll('[href]').forEach(el => {
		const href = el.getAttribute('href');
		if (href) el.setAttribute('href', resolve(href));
	});

	element.querySelectorAll('[src]').forEach(el => {
		const src = el.getAttribute('src');
		if (src) el.setAttribute('src', resolve(src));
	});

	element.querySelectorAll('[srcset]').forEach(el => {
		const srcset = el.getAttribute('srcset');
		if (srcset) {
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

			if (entries.length > 0) {
				el.setAttribute('srcset', entries.join(', '));
			} else {
				// Fallback: simple comma split for srcsets without descriptors
				const resolved = srcset.split(',').map(entry => {
					const parts = entry.trim().split(/\s+/);
					if (parts[0]) parts[0] = resolve(parts[0]);
					return parts.join(' ');
				}).join(', ');
				el.setAttribute('srcset', resolved);
			}
		}
	});

	element.querySelectorAll('[poster]').forEach(el => {
		const poster = el.getAttribute('poster');
		if (poster) el.setAttribute('poster', resolve(poster));
	});
}
