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

/** The element that actually carries a recovered `src` (img inside picture/wrappers). */
function recoveryCarrier(element: Element): Element {
	if (CARRIER_TAGS.has(element.tagName.toLowerCase())) return element;
	return element.querySelector('img') ?? element;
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
 *    attributes as `ResourceInput` values for the resource registry.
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

	// `querySelectorAll('*')` excludes the root itself, so seed the walk
	// with the root: a working-content root that is itself a media
	// candidate (e.g. a content element that is the sole <picture>) must
	// be handed to the handler too.
	const candidates: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover media inside template subtrees.
		if (candidate.closest('template')) continue;
		// Media nested inside a <noscript> is owned by the <noscript>
		// element's own promotion path (an inner img processed first would
		// mark the subtree and strand the fallback).
		if (candidate.tagName.toLowerCase() !== 'noscript' && candidate.closest('noscript') !== null) continue;
		// Skip elements already inside a processed media candidate (the
		// handler is idempotent and never owns a nested second candidate
		// inside one recovered/fallback-protected element).
		if (candidate.parentElement !== null && candidate.parentElement.closest(`[${MEDIA_STATE_ATTR}]`) !== null) continue;

		const view = adapter.view(candidate);
		if (!mediaRecoverHandler.applies(view, context)) continue;

		const result = mediaRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	// Engine-internal resource-registry bridge: the handler records the
	// selected primary resource on marker attributes; collect them as
	// RFC-3102 `ResourceInput` values (http/https only, deduplicated by
	// resolved URL in first-seen/document order).
	const seen = new Set<string>();
	const resourceInputs: ResourceInput[] = [];
	// `querySelectorAll` excludes the root itself, so include it explicitly
	// when it is the marked carrier (a root that is the sole media element).
	const marked: Element[] =
		root.getAttribute(MEDIA_STATE_ATTR) === 'recovered'
			? [root, ...Array.from(root.querySelectorAll(`[${MEDIA_STATE_ATTR}="recovered"]`))]
			: Array.from(root.querySelectorAll(`[${MEDIA_STATE_ATTR}="recovered"]`));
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

	return { processedCount, resourceInputs };
}
