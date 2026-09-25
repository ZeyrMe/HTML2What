/**
 * RFC-6201 Story B: live-source measurement cache preparation isolation.
 *
 * The lazy mobile-styles/small-images cache preparation that used to live
 * inline in `runAttemptCanonical` is now the pure application helper
 * `src/application/canonical-live-measurements.ts`. These tests pin its
 * contract (resolution order, single measurement per miss, cache-hit reuse,
 * returned values are the cached instances) and fail closed on contract drift
 * (no session/measurement-implementation/public-facade dependency, session
 * delegates the preparation, no compatibility aliases).
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveCanonicalLiveMeasurements } from '../../src/application/canonical-live-measurements';
import type { MobileStyleChange } from '../../src/core/input/prepare/mobile-styles';

interface RecorderHost {
	calls: string[];
	mobileStylesCache: MobileStyleChange[] | undefined;
	smallImagesCache: Set<string> | undefined;
}

function makeHost(): RecorderHost {
	return {
		calls: [],
		mobileStylesCache: undefined,
		smallImagesCache: undefined
	};
}

function bindHost(recorder: RecorderHost) {
	return {
		getCachedMobileStyles: () => {
			recorder.calls.push('get-mobile');
			return recorder.mobileStylesCache;
		},
		cacheMobileStyles: (styles: MobileStyleChange[]) => {
			recorder.calls.push('cache-mobile');
			recorder.mobileStylesCache = styles;
		},
		measureMobileStyles: (): MobileStyleChange[] => {
			recorder.calls.push('measure-mobile');
			return [{ selector: '.sidebar', styles: 'display: none;' }];
		},
		getCachedSmallImages: () => {
			recorder.calls.push('get-small');
			return recorder.smallImagesCache;
		},
		cacheSmallImages: (images: Set<string>) => {
			recorder.calls.push('cache-small');
			recorder.smallImagesCache = images;
		},
		measureSmallImages: (): Set<string> => {
			recorder.calls.push('measure-small');
			return new Set(['https://example.test/tiny.png']);
		}
	};
}

describe('RFC-6201 canonical live measurements', () => {
	test('measures mobile styles first, then small images, caching each once', () => {
		const recorder = makeHost();
		const result = resolveCanonicalLiveMeasurements(bindHost(recorder));
		// Historical order: mobile styles resolved before small images; each
		// cache is checked, populated on miss, and never re-measured.
		expect(recorder.calls).toEqual([
			'get-mobile',
			'measure-mobile',
			'cache-mobile',
			'get-small',
			'measure-small',
			'cache-small'
		]);
		expect(result.mobileStyles).toEqual([{ selector: '.sidebar', styles: 'display: none;' }]);
		expect(result.smallImages).toEqual(new Set(['https://example.test/tiny.png']));
		// The returned values are the cached instances.
		expect(result.mobileStyles).toBe(recorder.mobileStylesCache);
		expect(result.smallImages).toBe(recorder.smallImagesCache);
	});

	test('cache hit skips re-measurement and returns the cached instances', () => {
		const recorder = makeHost();
		const mobileStyles: MobileStyleChange[] = [{ selector: '.a', styles: 'color: red;' }];
		const smallImages = new Set(['https://example.test/x.png']);
		recorder.mobileStylesCache = mobileStyles;
		recorder.smallImagesCache = smallImages;
		const result = resolveCanonicalLiveMeasurements(bindHost(recorder));
		expect(recorder.calls).toEqual(['get-mobile', 'get-small']);
		expect(result.mobileStyles).toBe(mobileStyles);
		expect(result.smallImages).toBe(smallImages);
	});

	test('partial caches resolve only the missing measurement', () => {
		const recorder = makeHost();
		recorder.mobileStylesCache = [];
		const result = resolveCanonicalLiveMeasurements(bindHost(recorder));
		expect(recorder.calls).toEqual(['get-mobile', 'get-small', 'measure-small', 'cache-small']);
		expect(result.mobileStyles).toEqual([]);
		expect(result.smallImages).toEqual(new Set(['https://example.test/tiny.png']));
	});

	test('fail-closed: helper stays session-free, delegation wired, no aliases', () => {
		const helperSource = readFileSync(
			new URL('../../src/application/canonical-live-measurements.ts', import.meta.url),
			'utf8'
		);
		expect(helperSource).not.toMatch(/extraction-session/);
		expect(helperSource).not.toMatch(/evaluateMobileStyles/);
		expect(helperSource).not.toMatch(/findSmallImages/);
		expect(helperSource).not.toContain('export class');

		const sessionSource = readFileSync(
			new URL('../../src/application/extraction-session.ts', import.meta.url),
			'utf8'
		);
		// The attempt body delegates to the owner helper; cache preparation is
		// owned by the extracted canonical attempt helper.
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		const attemptSource = readFileSync(
			new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url),
			'utf8'
		);
		expect(attemptSource).toContain('resolveCanonicalLiveMeasurements');
		expect(sessionSource).not.toMatch(/if \(!this\._mobileStyles\)/);
		expect(sessionSource).not.toMatch(/if \(!this\._smallImages\)/);
		// The application helper owns the live-source measurement host binding.
		expect(attemptSource).toContain('evaluateMobileStyles(host.getSourceDocument(), host.isDebug())');
		expect(attemptSource).toContain('findSmallImages(host.getSourceDocument(), host.isDebug())');
	});
});
