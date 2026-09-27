/**
 * RFC-6201 Story C contract: extractor selector-stage attempt option
 * adaptation lives in a pure application helper, not in the session.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildExtractorSelectorAttemptOptions } from '../../src/application/attempt-options';
import type { ExtractionOptions } from '../../src/types';

describe('buildExtractorSelectorAttemptOptions', () => {
	test('keeps the extractor selector and disables scoring/hidden removal', () => {
		const base: ExtractionOptions = {
			url: 'https://example.test/a',
			removeLowScoring: true,
			removeHiddenElements: true,
		};
		const options = buildExtractorSelectorAttemptOptions(base, 'main article');
		expect(options.contentSelector).toBe('main article');
		expect(options.removeLowScoring).toBe(false);
		expect(options.removeHiddenElements).toBe(false);
		expect(options.url).toBe('https://example.test/a');
	});

	test('rebuilds from the base, dropping transient override keys', () => {
		const base: ExtractionOptions = { removeExactSelectors: true };
		// A caller that passed a previous override object must not leak it in.
		const previousOverride: Partial<ExtractionOptions> = {
			contentSelector: '.old-root',
			removeLowScoring: true,
		};
		const options = buildExtractorSelectorAttemptOptions(
			{ ...base, ...previousOverride, removeLowScoring: false },
			'.new-root',
		);
		expect(options.contentSelector).toBe('.new-root');
		expect(options.removeLowScoring).toBe(false);
		expect(options.removeHiddenElements).toBe(false);
		expect(options.removeExactSelectors).toBe(true);
	});

	test('does not mutate the base options object', () => {
		const base: ExtractionOptions = { removeLowScoring: true, removeHiddenElements: true };
		buildExtractorSelectorAttemptOptions(base, 'main');
		expect(base.removeLowScoring).toBe(true);
		expect(base.removeHiddenElements).toBe(true);
		expect(base.contentSelector).toBeUndefined();
	});
});

describe('the runtime host layer delegates selector-stage option adaptation', () => {
	test('the runtime host layer no longer owns the legacy inline rebuild', () => {
		const sessionSource = readFileSync(
			fileURLToPath(new URL('../../src/application/runtime-hosts.ts', import.meta.url)),
			'utf8',
		);
		expect(sessionSource).not.toMatch(/removeLowScoring:\s*false/);
		// RFC-6201 Story B: the session delegates the whole canonical attempt to
		// its application helper, which owns sync routing and selector rebuilds.
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		expect(readFileSync(
			fileURLToPath(new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url)),
			'utf8',
		)).toContain('routeSyncSourceExtraction(');
		expect(readFileSync(
			fileURLToPath(new URL('../../src/application/sync-source-recovery.ts', import.meta.url)),
			'utf8',
		)).toContain('buildExtractorSelectorAttemptOptions');
	});
});
