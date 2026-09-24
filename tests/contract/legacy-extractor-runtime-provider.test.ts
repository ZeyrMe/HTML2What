import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { extractorRegistryProvider } from '../../src/sources/extractor-registry-provider';

/**
 * RFC-4406 boundary (updated for the RFC-6201 Story B/D runner rename):
 * the source-local extractor runner (`src/sources/extractor-runner.ts`)
 * must not depend on the concrete legacy `ExtractorRegistry`. The dependency is
 * owned exclusively by the source-local provider
 * (`src/sources/extractor-registry-provider.ts`), which forwards at call time so
 * registry static-method spies keep intercepting.
 */

const RUNNER_PATH = fileURLToPath(new URL('../../src/sources/extractor-runner.ts', import.meta.url));
const OLD_RUNTIME_PATH = fileURLToPath(new URL('../../src/sources/extractor-runtime.ts', import.meta.url));

describe('legacy extractor runner registry provider boundary', () => {
	test('extractor-runner has no direct import of the concrete registry', () => {
		const source = readFileSync(RUNNER_PATH, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.\/extractor-registry'/);
		expect(source).not.toMatch(/\bExtractorRegistry\b/);
	});

	test('the old extractor-runtime file no longer exists', () => {
		expect(existsSync(OLD_RUNTIME_PATH)).toBe(false);
	});

	test('provider forwards lookups to the concrete registry at call time (spy-visible)', () => {
		const document = {} as Document;
		const url = 'https://provider-boundary.example/x';
		const options = { encoding: 'utf-8' } as never;
		const handle = { marker: 'handle' } as never;

		const findExtractor = vi
			.spyOn(ExtractorRegistry, 'findExtractor')
			.mockReturnValue(handle);
		const findAsyncExtractor = vi
			.spyOn(ExtractorRegistry, 'findAsyncExtractor')
			.mockReturnValue(handle);
		const findPreferredAsyncExtractor = vi
			.spyOn(ExtractorRegistry, 'findPreferredAsyncExtractor')
			.mockReturnValue(handle);

		expect(extractorRegistryProvider.findExtractor(document, url, undefined, options)).toBe(handle);
		expect(extractorRegistryProvider.findAsyncExtractor(document, url)).toBe(handle);
		expect(extractorRegistryProvider.findPreferredAsyncExtractor(document, url)).toBe(handle);

		expect(findExtractor).toHaveBeenCalledWith(document, url, undefined, options);
		expect(findAsyncExtractor).toHaveBeenCalledWith(document, url, undefined, undefined);
		expect(findPreferredAsyncExtractor).toHaveBeenCalledWith(document, url, undefined, undefined);

		findExtractor.mockRestore();
		findAsyncExtractor.mockRestore();
		findPreferredAsyncExtractor.mockRestore();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});
});
