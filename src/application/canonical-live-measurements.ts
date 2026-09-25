/**
 * RFC-6201 Story B: live-source measurement cache preparation as an explicit
 * application helper.
 *
 * The lazy cache preparation that historically lived inline in the canonical
 * attempt body (`runAttemptCanonical` on the application session) — evaluate
 * mobile styles on the live source document (the working clone carries no
 * CSSOM of its own) and measure small images on the live source document
 * (computed layout needs the source's window, which clones do not carry),
 * both cached across retries — moved here verbatim. The helper is a pure
 * restructuring: same order (mobile styles first, small images second), same
 * cache-hit semantics (a cached value is returned without re-measurement),
 * same single measurement per kind per cache miss. The measurements
 * themselves run on the live source document through the injected host; no
 * five-stage logic moves here.
 *
 * All session/DOM access flows through the injected host; the helper imports
 * no extraction session, measurement implementation, or public facade, and
 * adds no public API.
 */

import type { MobileStyleChange } from '../core/input/prepare/mobile-styles';

/**
 * Minimal explicit host surface the measurement-cache helper may touch.
 * Implemented by the session owner; the helper performs no other DOM or
 * session access.
 */
export interface CanonicalLiveMeasurementsHost {
	/** Session-cached mobile-style changes, if already measured. */
	getCachedMobileStyles(): MobileStyleChange[] | undefined;
	/** Persist the measured mobile-style changes into the session cache. */
	cacheMobileStyles(styles: MobileStyleChange[]): void;
	/** Measure mobile-style changes on the live source document. */
	measureMobileStyles(): MobileStyleChange[];
	/** Session-cached small-image URL set, if already measured. */
	getCachedSmallImages(): Set<string> | undefined;
	/** Persist the measured small-image URL set into the session cache. */
	cacheSmallImages(images: Set<string>): void;
	/** Measure small images on the live source document. */
	measureSmallImages(): Set<string>;
}

/** Live-source measurements resolved for one canonical attempt. */
export interface CanonicalLiveMeasurements {
	/** Mobile-style changes measured on the live source document. */
	readonly mobileStyles: MobileStyleChange[];
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
}

/**
 * Resolve the live-source measurements for one canonical attempt, populating
 * the session caches on first use: mobile styles first, then small images,
 * each measured at most once per cache miss and never re-measured on a cache
 * hit. Same order and cache semantics as the historical inline body.
 */
export function resolveCanonicalLiveMeasurements(
	host: CanonicalLiveMeasurementsHost
): CanonicalLiveMeasurements {
	let mobileStyles = host.getCachedMobileStyles();
	if (!mobileStyles) {
		mobileStyles = host.measureMobileStyles();
		host.cacheMobileStyles(mobileStyles);
	}
	let smallImages = host.getCachedSmallImages();
	if (!smallImages) {
		smallImages = host.measureSmallImages();
		host.cacheSmallImages(smallImages);
	}
	return { mobileStyles, smallImages };
}
