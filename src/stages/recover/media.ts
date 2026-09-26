/**
 * RFC-4404 Story C — production wiring for the media family switch.
 *
 * Runs the unified `media.recover` handler (Story B) over the working
 * content subtree through the shared RFC-4201 `StandardDomAdapter` (the
 * same adapter the math/code recover passes use — no concrete
 * linkedom/JSDOM import, no host globals, no exporter dependency). This
 * replaces the legacy body-level `_resolveNoscriptImages` pass (noscript /
 * lazy placeholder promotion) that used to run in `Defuddle.parse()`
 * before content selection.
 *
 * Ordering contract (mirrors the handler's documented requirement): media
 * recovery runs in the `recover` stage, *before* hidden-element removal,
 * before class-based removals and before the `noscript` tag is stripped —
 * that is when lazy attributes, `<picture>` sources and `<noscript>`
 * fallbacks are still observable. Relative URLs are resolved against the
 * source effective URL handed in as `sourceUrl`; without one the handler
 * fails closed (`fallback`) and the element is kept for the later
 * `resolveRelativeUrls` step.
 *
 * Filter policy stays out: tracking-pixel and small-image decisions belong
 * to the filter stage and are never made here; every kept element is
 * protected (`verbatim`) so the filter decides later.
 *
 * Resource registry bridge (engine-internal): `HandlerResult` has no
 * resource channel yet (RFC-4201 open question), so the pass collects the
 * recovered primary resources from the `data-defuddle-media-src` markers
 * and returns them as RFC-3102 `ResourceInput` values. They are consumed
 * by the normalize-stage dedup module (`media-resources.ts`), which builds
 * the frozen `ResourceRegistry` for the media family. Nothing here enters
 * the runtime public API.
 *
 * Fail-closed: the handler is total and never throws; unrecoverable
 * candidates are kept in place, marked `fallback` and protected verbatim.
 *
 * Media-family element standardization: the canonical recover-stage
 * rules for media playback elements run here as the private helper
 * `standardizeMediaElements` below:
 *
 * - `video:not([controls])` gets `controls` added, so recovered video
 *   sources stay playable in exported output;
 * - `lite-youtube` is converted to the equivalent embed iframe.
 *
 * A `lite-youtube` without a `videoid` is kept as-is; the iframe keeps
 * the standard attribute defaults (width 560, height 315,
 * `https://www.youtube.com/embed/{id}` src, `videotitle`/default title,
 * frameBorder 0, the standard `allow` list and `allowfullscreen`).
 * Both rules are naturally idempotent.
 */

import type { ResourceInput } from '../../profile/resources';
import type { HandlerContext } from '../../handlers/contracts';
import {
	MEDIA_SRC_ATTR,
	MEDIA_SOURCE_ATTR,
	MEDIA_STATE_ATTR,
	mediaRecoverHandler,
} from '../../handlers/media/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';

/** Result of one media recovery pass over the working subtree. */
export interface MediaRecoveryStats {
	/** Candidates the handler reported as applied (recovered or fallback). */
	readonly processedCount: number;
	/**
	 * Engine-internal resource-registry bridge: the recovered primary
	 * resources as RFC-3102 `ResourceInput` values (http/https only,
	 * deduplicated by URL in document order). Not a public API.
	 */
	readonly resourceInputs: readonly ResourceInput[];
}

const MEDIA_URL_PATTERN = /^https?:\/\//i;
const CARRIER_TAGS = new Set(['img', 'video', 'audio', 'iframe']);

/**
 * Local ancestor walks (RFC-6201 Story C): replace `Element.closest`
 * with explicit `parentElement` traversal so the module stays free of
 * engine-wide query APIs. Tag comparisons lowercase the tag name to
 * stay HTML case-insensitive, like the selector engine did.
 */

/** `closest('template')` equivalent: self-inclusive ancestor check. */
function isInsideTemplate(candidate: Element): boolean {
	for (let node: Element | null = candidate; node !== null; node = node.parentElement) {
		if (node.tagName.toLowerCase() === 'template') return true;
	}
	return false;
}

/**
 * `closest('noscript')` on the strict ancestor chain only: the candidate
 * itself is deliberately excluded (the `<noscript>` element owns the
 * standalone-fallback promotion path and must stay a candidate).
 */
function isInsideNoscript(candidate: Element): boolean {
	for (let node = candidate.parentElement; node !== null; node = node.parentElement) {
		if (node.tagName.toLowerCase() === 'noscript') return true;
	}
	return false;
}

/**
 * `parentElement.closest('[data-defuddle-media-state]')` equivalent:
 * self-inclusive check starting at the parent — the candidate itself
 * already carrying the state marker does not disqualify it.
 */
function hasProcessedMediaAncestor(candidate: Element, attr: string): boolean {
	for (let node = candidate.parentElement; node !== null; node = node.parentElement) {
		if (node.hasAttribute(attr)) return true;
	}
	return false;
}

/** The element that actually carries a recovered `src` (img inside picture/wrappers). */
function recoveryCarrier(element: Element): Element {
	if (CARRIER_TAGS.has(element.tagName.toLowerCase())) return element;
	return firstDescendantImg(element) ?? element;
}

/**
 * Root-scoped explicit `childNodes` DFS: the first `img` descendant of
 * `element` in document order, or `undefined`. Unlike a `querySelector`
 * call this never escapes the passed-in subtree and never matches the
 * root itself.
 */
function firstDescendantImg(node: Element): Element | undefined {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;
		const element = child as Element;
		if (element.tagName.toLowerCase() === 'img') return element;
		const nested = firstDescendantImg(element);
		if (nested) return nested;
	}
	return undefined;
}

/**
 * Local, whole-tree-scan-free element walk: collects `node`'s element
 * descendants (never `node` itself) in document order. Replaces the legacy
 * `querySelectorAll('*')` / attribute-selector subtree scans with an
 * explicit `childNodes` recursion; the caller decides per element.
 */
function collectDescendantElements(
	node: Element,
	predicate: (element: Element) => boolean,
	out: Element[],
): void {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;
		const element = child as Element;
		if (predicate(element)) out.push(element);
		collectDescendantElements(element, predicate, out);
	}
}

/**
 * Media-family element standardization (canonical media recover rules):
 *
 * - Add `controls` to `<video>` elements that lack it.
 * - Convert `<lite-youtube videoid="…">` to the equivalent embed iframe
 *   (default 560x315 player). Elements without a `videoid` are kept.
 *
 * Runs after the `media.recover` candidate loop. Returns the number of
 * converted elements for the pass `processedCount`. Naturally idempotent:
 * after one pass nothing matches again.
 */
function standardizeMediaElements(root: Element, doc: Document): number {
	let processedCount = 0;

	// Add controls to video elements that don't have them. Root-scoped
	// recursion collects the snapshot before any mutation, and matching
	// elements are visited in document order.
	const videos: Element[] = [];
	collectDescendantElements(
		root,
		el => el.tagName.toLowerCase() === 'video' && !el.hasAttribute('controls'),
		videos,
	);
	for (const el of videos) {
		el.setAttribute('controls', '');
		processedCount++;
	}

	// Convert lite-youtube elements. Same root-scoped recursion snapshot as
	// above (HTML tag names matched case-insensitively via the lowercased
	// tag name).
	const liteYoutubeElements: Element[] = [];
	collectDescendantElements(
		root,
		el => el.tagName.toLowerCase() === 'lite-youtube',
		liteYoutubeElements,
	);
	for (const el of liteYoutubeElements) {
		const videoId = el.getAttribute('videoid');
		if (!videoId) continue;

		const iframe = doc.createElement('iframe');
		iframe.width = '560';
		iframe.height = '315';
		iframe.src = `https://www.youtube.com/embed/${videoId}`;
		iframe.title = el.getAttribute('videotitle') || 'YouTube video player';
		iframe.frameBorder = '0';
		iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
		iframe.setAttribute('allowfullscreen', '');

		el.replaceWith(iframe);
		processedCount++;
	}

	return processedCount;
}

/**
 * Run the Story C media recovery pass over `root`:
 *
 * 1. walk the subtree in document order and hand every element that
 *    `applies` to the unified `media.recover` handler;
 * 2. skip elements that earlier candidate runs already detached, skip
 *    `template` subtrees the handler never owns, and skip media elements
 *    nested inside a `<noscript>` (the `<noscript>` element itself owns
 *    the standalone-fallback promotion path);
 * 3. collect the recovered primary resources from the handler's marker
 *    attributes as `ResourceInput` values for the resource registry;
 * 4. run the media element standardization (video `controls`,
 *    `lite-youtube` → iframe) after the candidate loop.
 *
 * Mutations happen in place on the working clone; nothing is returned
 * except counters and the resource bridge for profiling/debug.
 */
export function recoverMediaFamily(
	root: Element,
	doc: Document,
	sourceUrl: string | null,
): MediaRecoveryStats {
	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl };

	// Local childNodes recursion replaces the legacy `querySelectorAll('*')`
	// snapshot; it excludes the root itself, so seed the walk with the root:
	// a working-content root that is itself a media candidate (e.g. a
	// content element that is the sole <picture>) must be handed to the
	// handler too.
	const descendants: Element[] = [];
	collectDescendantElements(root, () => true, descendants);
	const candidates: Element[] = [root, ...descendants];
	let handlerCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover media inside template subtrees.
		if (isInsideTemplate(candidate)) continue;
		// Media nested inside a <noscript> is owned by the <noscript>
		// element's own promotion path (an inner img processed first would
		// mark the subtree and strand the fallback).
		if (candidate.tagName.toLowerCase() !== 'noscript' && isInsideNoscript(candidate)) continue;
		// Skip elements already inside a processed media candidate (the
		// handler is idempotent and never owns a nested second candidate
		// inside one recovered/fallback-protected element).
		if (hasProcessedMediaAncestor(candidate, MEDIA_STATE_ATTR)) continue;

		const view = adapter.view(candidate);
		if (!mediaRecoverHandler.applies(view, context)) continue;

		const result = mediaRecoverHandler.run(view, context);
		if (result.changed) handlerCount++;
	}

	// Media-family element standardization (video `controls`,
	// `lite-youtube` → iframe) runs in the same media recover pass, after
	// the handler candidate loop (see `standardizeMediaElements`).
	const standardizedCount = standardizeMediaElements(root, doc);

	// Engine-internal resource-registry bridge: the handler records the
	// selected primary resource on marker attributes; collect them as
	// RFC-3102 `ResourceInput` values (http/https only, deduplicated by
	// resolved URL in first-seen/document order).
	const seen = new Set<string>();
	const resourceInputs: ResourceInput[] = [];
	// Local recursion replaces the legacy
	// `querySelectorAll([data-…-state="recovered"])` scan; it excludes the
	// root itself, so include it explicitly when it is the marked carrier
	// (a root that is the sole media element).
	const marked: Element[] = [];
	if (root.getAttribute(MEDIA_STATE_ATTR) === 'recovered') marked.push(root);
	collectDescendantElements(
		root,
		el => el.getAttribute(MEDIA_STATE_ATTR) === 'recovered',
		marked,
	);
	for (const element of marked) {
		const url = element.getAttribute(MEDIA_SRC_ATTR);
		if (url === null || !MEDIA_URL_PATTERN.test(url) || seen.has(url)) continue;
		seen.add(url);
		const carrier = recoveryCarrier(element);
		const alt = carrier.getAttribute('alt');
		const title = carrier.getAttribute('title');
		const source = element.getAttribute(MEDIA_SOURCE_ATTR);
		resourceInputs.push({
			url,
			...(alt !== null && alt !== '' ? { alt } : {}),
			...(title !== null && title !== '' ? { title } : {}),
			...(source !== null && source !== '' ? { source } : {}),
		});
	}

	return { processedCount: handlerCount + standardizedCount, resourceInputs };
}

/**
 * Effective base URL for the media recover stage (RFC-6201 migration of the
 * legacy `ExtractionSession.mediaRecoverBaseUrl` StageHost capability):
 * the document `<base href>` resolved against the effective page URL,
 * falling back to the page URL — identical policy to `resolveRelativeUrls`.
 *
 * Pure and fail-closed: no session, no host, no globals. Without an
 * effective page URL the answer is `null` (the media recover handler then
 * fails closed and keeps relative URLs for the later normalize-stage
 * `resolveRelativeUrls` pass); an invalid `<base href>` falls back to the
 * page URL instead of throwing.
 */
export function mediaRecoverBaseUrl(
	doc: Document,
	docUrl: string | null | undefined,
): string | null {
	if (!docUrl) return null;
	const baseEl = findFirstBaseElement(doc);
	const baseHref = baseEl?.getAttribute('href');
	if (!baseHref) return docUrl;
	try {
		return new URL(baseHref, docUrl).href;
	} catch {
		return docUrl;
	}
}

/**
 * First `base` element carrying an `href` attribute in document order, or
 * null. Explicit pre-order walk replacing the historical `base[href]`
 * selector lookup on the document — the same stage-native walk the
 * normalize-stage URL resolution family uses (src/stages/normalize/urls.ts).
 * The `base` element lives in `<head>`, outside the recovered content
 * subtree, so the lookup stays document-wide by design.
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
