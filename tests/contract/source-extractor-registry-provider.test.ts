import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { sourceExtractorRegistryProvider } from '../../src/sources/extractor-registry-provider';

/**
 * RFC-6201 source-owned registry provider boundary (fail-closed contract
 * tests). The source execution module (`src/sources/execution.ts`) must not
 * depend on the concrete `ExtractorRegistry`. The dependency is owned
 * exclusively by the source-owned provider
 * (`src/sources/extractor-registry-provider.ts`), which forwards at call
 * time so registry static-method spies keep intercepting.
 */

const EXECUTION_PATH = fileURLToPath(new URL('../../src/sources/execution.ts', import.meta.url));
const OLD_RUNNER_PATH = fileURLToPath(new URL('../../src/sources/extractor-runner.ts', import.meta.url));
const OLD_RUNTIME_PATH = fileURLToPath(new URL('../../src/sources/extractor-runtime.ts', import.meta.url));
const PROVIDER_PATH = fileURLToPath(new URL('../../src/sources/extractor-registry-provider.ts', import.meta.url));

describe('source extractor registry provider boundary', () => {
	test('execution has no direct import of the concrete registry', () => {
		const source = readFileSync(EXECUTION_PATH, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.\/extractor-registry'/);
		expect(source).not.toMatch(/\bExtractorRegistry\b/);
	});

	test('provider takes its extractor type from contracts without referring back to execution', () => {
		const source = readFileSync(PROVIDER_PATH, 'utf8');
		expect(source).toMatch(/import type \{[^}]*\bSourceExtractor\b[^}]*\} from '\.\/contracts'/);
		expect(source).not.toMatch(/from\s+['"]\.\/execution['"]/);
	});

	test('the old extractor-runner file no longer exists', () => {
		expect(existsSync(OLD_RUNNER_PATH)).toBe(false);
	});

	test('the old extractor-runtime file no longer exists', () => {
		expect(existsSync(OLD_RUNTIME_PATH)).toBe(false);
	});

	test('provider declares the source-owned provider type, not legacy naming', () => {
		const source = readFileSync(PROVIDER_PATH, 'utf8');
		expect(source).toMatch(/export interface SourceExtractorRegistryProvider/);
		expect(source).toMatch(/export const sourceExtractorRegistryProvider: SourceExtractorRegistryProvider/);
		expect(source).not.toMatch(/\bLegacyExtractorRegistryProvider\b/);
		expect(source).not.toMatch(/legacy/i);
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

		expect(sourceExtractorRegistryProvider.findExtractor(document, url, undefined, options)).toBe(handle);
		expect(sourceExtractorRegistryProvider.findAsyncExtractor(document, url)).toBe(handle);
		expect(sourceExtractorRegistryProvider.findPreferredAsyncExtractor(document, url)).toBe(handle);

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
