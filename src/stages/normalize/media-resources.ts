/**
 * RFC-4404 Story C — media resource deduplication (normalize stage,
 * resource layer).
 *
 * Mechanical extraction of the upstream `Defuddle._deduplicateImages` family
 * of helpers (`_keepBestImage`, `_pickBestImage`, `_noVisibleContentBetween`,
 * `_normalizeSrc`, `_getLargestImageSrc`, URL-width parsing) out of the
 * orchestrator class into the normalize stage, next to the canonicalizer,
 * where the media family's resource decisions now live.
 *
 * The recovered primary resources from the `recover` stage (the engine-internal
 * `ResourceInput` bridge in `src/stages/recover/media.ts`) are folded into a
 * frozen RFC-3102 `ResourceRegistry` here — entries are canonicalized and
 * deduplicated by canonical URL, so repeated recovered images yield one
 * registry resource. The registry is the media family's resource-layer
 * output; the DOM dedup policy below is unchanged from the frozen upstream behavior
 * (behavior freeze: same groups, same winner selection, same adjacency
 * rules), it only moved layers.
 *
 * This module is engine-internal: it is not exported from `src/node.ts` (the public entry) /
 * the public entries (`src/node.ts` / `src/browser.ts`) and the registry is not part of the public API yet.
 */

import { createResourceRegistry, type ResourceInput, type ResourceRegistry } from '../../profile/resources';

/** Result of the media deduplication pass. */
export interface MediaDedupResult {
	/** Frozen resource registry built from the recover-stage resource bridge. */
	readonly registry: ResourceRegistry | undefined;
	/** Number of duplicate `<img>` elements removed. */
	readonly removedCount: number;
}

/** Strip protocol and query string for loose URL comparison (legacy `_normalizeSrc`). */
export function normalizeMediaSrc(url: string): string {
	return url.replace(/^https?:\/\//, '').split('?')[0] || '';
}

// Matches width hints in CDN image URLs:
//   imgproxy:    /width:1300/  or /w:1300/
//   Cloudinary:  /w_1300/ or ,w_1300,
//   Query param: ?w=1300 or &width=1300 or ?width=1300
//   Next.js:     ?w=1300
const URL_WIDTH_PATTERN = /(?:width[=:/]|[/,?&]w[_:=])(\d+)/;

/** Get the largest available src from an img element (legacy `_getLargestImageSrc`). */
export function getLargestImageSrc(img: Element): string {
	const srcset = img.getAttribute('srcset') || '';
	if (!srcset) return img.getAttribute('src') || '';

	// Parse srcset entries: each ends with a width descriptor (e.g. "424w")
	// URLs may contain commas (e.g. Substack CDN), so split on width descriptors
	const entryPattern = /(.+?)\s+(\d+(?:\.\d+)?)w/g;
	let bestUrl = '';
	let bestWidth = 0;
	let match;
	let lastIndex = 0;

	while ((match = entryPattern.exec(srcset)) !== null) {
		const rawUrl = match[1];
		const rawWidth = match[2];
		if (!rawUrl || !rawWidth) continue;
		let url = rawUrl.trim();
		if (lastIndex > 0) {
			url = url.replace(/^,\s*/, '');
		}
		lastIndex = entryPattern.lastIndex;

		const width = parseFloat(rawWidth);
		if (url && width > bestWidth) {
			bestWidth = width;
			bestUrl = url;
		}
	}

	let url = bestUrl || img.getAttribute('src') || '';

	// Strip CDN width/crop constraints to get the full resolution image
	// (e.g. Cloudinary-style params: ,w_852,c_limit → removed)
	url = url.replace(/,w_\d+/g, '').replace(/,c_\w+/g, '');

	return url;
}

function urlWidth(img: Element): number {
	const src = img.getAttribute('src') || '';
	const m = src.match(URL_WIDTH_PATTERN);
	return m?.[1] ? parseInt(m[1], 10) : 0;
}

function pickBestImage(a: Element, b: Element): Element {
	// Tier 1: prefer images with srcset or inside <picture>
	const tierA = a.getAttribute('srcset') ? 2 : hasAncestorTag(a, 'PICTURE') ? 1 : 0;
	const tierB = b.getAttribute('srcset') ? 2 : hasAncestorTag(b, 'PICTURE') ? 1 : 0;
	if (tierA !== tierB) return tierA > tierB ? a : b;

	// Tier 2: compare URL width hints within the same tier
	const widthA = urlWidth(a);
	const widthB = urlWidth(b);
	if (widthA !== widthB) return widthA > widthB ? a : b;

	return a;
}

function keepBestImage(group: Element[]): void {
	let best = group[0];
	if (!best) return;
	for (let i = 1; i < group.length; i++) {
		const candidate = group[i];
		if (!candidate) continue;
		const winner = pickBestImage(best, candidate);
		(winner === best ? candidate : best).remove();
		best = winner;
	}
}

/**
 * True when nothing but whitespace and wrapper markup sits between `a` and `b`
 * in document order (`a` must precede `b`). Used to confirm two <img> are a
 * genuine lazy-load duplicate pair rather than distinct images separated by text.
 */
function noVisibleContentBetween(a: Node, b: Node): boolean {
	const next = (node: Node | null): Node | null => {
		if (!node) return null;
		if (node.firstChild) return node.firstChild;
		let n: Node | null = node;
		while (n) {
			if (n.nextSibling) return n.nextSibling;
			n = n.parentNode;
		}
		return null;
	};
	const TEXT_NODE = 3;
	for (let node = next(a); node && node !== b; node = next(node)) {
		if (node.nodeType === TEXT_NODE) {
			if ((node.textContent || '').trim()) return false;
		}
	}
	return true;
}

/** Collect `<img>` descendants of `root` in document order, excluding `root` itself. */
function collectImgs(root: Element, imgs: Element[] = []): Element[] {
	for (const child of root.childNodes) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (el.tagName === 'IMG') imgs.push(el);
			else collectImgs(el, imgs);
		}
	}
	return imgs;
}

/** True when any ancestor of `el` has the given tag (picture semantics, `el` excluded). */
function hasAncestorTag(el: Element, tag: string): boolean {
	for (let node = el.parentNode; node; node = node.parentNode) {
		if (node.nodeType === 1 && (node as Element).tagName === tag) return true;
	}
	return false;
}

/** Collect elements with the given tag among `root`'s descendants in document order (excluding `root`). */
function collectByTag(root: Element, tag: string, out: Element[] = []): Element[] {
	for (const child of root.childNodes) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (el.tagName === tag) out.push(el);
			collectByTag(el, tag, out);
		}
	}
	return out;
}

/** True when any descendant of `root` is an `<img>` (never `root` itself). */
function hasImgDescendant(root: Element): boolean {
	for (const child of root.childNodes) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (el.tagName === 'IMG') return true;
			if (hasImgDescendant(el)) return true;
		}
	}
	return false;
}

/** True when any descendant of `root` is a `<figcaption>` (never `root` itself). */
function hasFigcaptionDescendant(root: Element): boolean {
	for (const child of root.childNodes) {
		if (child.nodeType === 1) {
			const el = child as Element;
			if (el.tagName === 'FIGCAPTION') return true;
			if (hasFigcaptionDescendant(el)) return true;
		}
	}
	return false;
}

/**
 * Nearest `<figure>` among `el` itself and its ancestors (closest semantics).
 */
function closestFigure(el: Element): Element | null {
	for (let node: Node | null = el; node; node = node.parentNode) {
		if (node.nodeType === 1 && (node as Element).tagName === 'FIGURE') return node as Element;
	}
	return null;
}

/**
 * Remove the cover/hero image from content when it matches the page's
 * metadata image (og:image). The image is already captured as the result
 * image; keeping it inline duplicates information.
 * Only removes when the image is not inside a figure with a caption
 * (captioned figures are intentional content references).
 * Returns the highest-resolution URL from the image's srcset (if available)
 * so callers can upgrade the metadata image.
 */
export function removeCoverImage(body: Element, metadataImage: string): string | undefined {
	if (!metadataImage) return;

	const metaNorm = normalizeMediaSrc(metadataImage);

	for (const img of collectImgs(body)) {
		const src = img.getAttribute('src') || '';
		if (!src || src.startsWith('data:')) continue;
		if (normalizeMediaSrc(src) !== metaNorm) continue;

		const bestUrl = getLargestImageSrc(img);

		// Don't remove if inside a figure with a caption (intentional content use)
		const figure = closestFigure(img);
		if (figure && hasFigcaptionDescendant(figure)) return bestUrl;

		img.remove();
		return bestUrl;
	}
}

/**
 * Remove duplicate images within figures and adjacent elements, keeping the
 * highest resolution version. Handles Reader mode and lazy-load hydration
 * creating a second copy alongside the original. Runs in the normalize
 * stage after all image recovery and URL resolution is complete, and builds
 * the media family's frozen resource registry from the recover-stage bridge.
 */
export function deduplicateMediaImages(
	body: Element,
	resourceInputs: readonly ResourceInput[] = [],
	baseUrl: string | undefined,
): MediaDedupResult {
	// Resource layer: fold the recover-stage primary resources into the
	// frozen RFC-3102 registry (canonical-URL dedup, first metadata wins).
	// The bridge only emits absolute http(s) URLs, so the base is a no-op
	// placeholder when the page has no effective URL.
	const registryResult = createResourceRegistry(resourceInputs, baseUrl ?? 'about:blank');
	const registry = registryResult.ok ? registryResult.value : undefined;

	let removedCount = 0;

	for (const figure of collectByTag(body, 'FIGURE')) {
		const figImgs = collectImgs(figure).filter(
			img => !hasAncestorTag(img, 'NOSCRIPT') && img.parentElement,
		);
		if (figImgs.length < 2) continue;

		// Group by alt text; empty-alt images share one group
		const groups = new Map<string | null, Element[]>();
		for (const img of figImgs) {
			const src = img.getAttribute('src') || '';
			if (!src || src.startsWith('data:')) continue;
			const key = (img.getAttribute('alt') || '').trim() || null;
			const group = groups.get(key) || [];
			group.push(img);
			groups.set(key, group);
		}

		for (const [key, group] of groups) {
			if (group.length < 2) continue;
			const firstImage = group[0];
			if (!firstImage) continue;
			// Same-src images with alt text are legitimate repeats, not dupes
			if (key !== null && group.every(img => img.getAttribute('src') === firstImage.getAttribute('src'))) continue;
			keepBestImage(group);
			removedCount += group.length - 1;
		}
	}

	// Also deduplicate images outside figures that are the same image rendered
	// twice by lazy-load hydration: a placeholder/low-res copy *alongside* the
	// real one. Only collapse when the two <img> are genuinely adjacent in the
	// DOM — distinct article images separated by text are real content even when
	// they share generic or boilerplate alt text (e.g. alt="image", or a CMS
	// that reuses the article title as alt), so they must be kept (#286).
	const imgs = collectImgs(body);
	for (let i = 0; i < imgs.length - 1; i++) {
		const img = imgs[i];
		if (!img) continue;
		if (!img.parentElement) continue; // already removed as a loser
		if (hasAncestorTag(img, 'NOSCRIPT') || closestFigure(img)) continue;

		const alt = (img.getAttribute('alt') || '').trim();
		if (!alt) continue;
		const src = img.getAttribute('src') || '';
		if (!src || src.startsWith('data:')) continue;

		const other = imgs[i + 1];
		if (!other) continue;
		if (!other.parentElement) continue;
		if (hasAncestorTag(other, 'NOSCRIPT') || closestFigure(other)) continue;

		if ((other.getAttribute('alt') || '').trim() !== alt) continue;
		const otherSrc = other.getAttribute('src') || '';
		if (!otherSrc || otherSrc.startsWith('data:')) continue;
		if (otherSrc === src) continue; // legitimate repeat (same image twice)

		// Require true adjacency: only whitespace/wrapper markup between them.
		if (!noVisibleContentBetween(img, other)) continue;

		keepBestImage([img, other]);
		removedCount += 1;
	}

	// Remove lightbox duplicate images: a standalone <img> whose src matches
	// the href of a sibling <a> that already contains its own <img>.
	// Pattern: <a href="full.jpg"><img src="thumb.jpg"></a><img src="full.jpg">
	for (const img of collectImgs(body)) {
		if (!img.parentElement) continue;
		if (hasAncestorTag(img, 'A') || closestFigure(img) || hasAncestorTag(img, 'NOSCRIPT')) continue;

		const src = img.getAttribute('src') || '';
		if (!src || src.startsWith('data:')) continue;

		const parent = img.parentElement;
		const normalizedSrc = normalizeMediaSrc(src);
		// `:scope > a[href]` semantics: only direct element children of `parent`.
		for (const child of parent.childNodes) {
			if (child.nodeType !== 1) continue;
			const link = child as Element;
			if (link.tagName !== 'A' || !link.getAttribute('href')) continue;
			if (!hasImgDescendant(link)) continue;
			const href = link.getAttribute('href') || '';
			if (normalizedSrc === normalizeMediaSrc(href)) {
				img.remove();
				removedCount += 1;
				break;
			}
		}
	}

	return { registry, removedCount };
}
