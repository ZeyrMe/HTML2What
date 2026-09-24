import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { extractorRegistryProvider } from '../../src/sources/extractor-registry-provider';

/**
 * RFC-4406 boundary: the generic extractor runtime (`src/sources/extractor-runtime.ts`)
 * must not depend on the concrete legacy `ExtractorRegistry`. The dependency is
 * owned exclusively by the source-local provider
 * (`src/sources/extractor-registry-provider.ts`), which forwards at call time so
 * registry static-method spies keep intercepting.
 */

const RUNTIME_PATH = fileURLToPath(new URL('../../src/sources/extractor-runtime.ts', import.meta.url));

describe('legacy extractor runtime registry provider boundary', () => {
	test('extractor-runtime has no direct import of the concrete registry', () => {
		const source = readFileSync(RUNTIME_PATH, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.\/extractor-registry'/);
		expect(source).not.toMatch(/\bExtractorRegistry\b/);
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
