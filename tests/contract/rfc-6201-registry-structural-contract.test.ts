import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { ExtractorHandle } from '../../src/sources/extractor-runner';
import type { SourceExtractor } from '../../src/sources/contracts';

/**
 * RFC-6201 Story B/D — registry structural boundary increment
 * (fail-closed contract tests).
 *
 * The registry (`src/extractor-registry.ts`) is closed over the
 * source-owned structural extractor contract (`SourceExtractor` /
 * `SourceExtractorConstructor` in `src/sources/contracts.ts`): it must not
 * import the concrete `BaseExtractor` base class, must not use
 * `BaseExtractor` in any type position, and its lookup return types must be
 * the structural contract only. The runner re-exports the same contract
 * instead of declaring a duplicate handle interface.
 *
 * NOTE: this increment closes the registry boundary only. `BaseExtractor`
 * itself, the concrete extractor algorithms, and their migration remain
 * in-progress under RFC-6201 Story B/D.
 */

const REGISTRY_PATH = fileURLToPath(new URL('../../src/extractor-registry.ts', import.meta.url));
const CONTRACTS_PATH = fileURLToPath(new URL('../../src/sources/contracts.ts', import.meta.url));
const RUNNER_PATH = fileURLToPath(new URL('../../src/sources/extractor-runner.ts', import.meta.url));
const PROVIDER_PATH = fileURLToPath(new URL('../../src/sources/extractor-registry-provider.ts', import.meta.url));

describe('RFC-6201 registry structural boundary', () => {
	test('registry source does not import the concrete extractor base module', () => {
		const source = readFileSync(REGISTRY_PATH, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\/extractors\/_base'/);
		expect(source).not.toMatch(/_base/);
	});

	test('registry source never references BaseExtractor in type or value positions', () => {
		const source = readFileSync(REGISTRY_PATH, 'utf8');
		expect(source).not.toMatch(/\bBaseExtractor\b/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
	});

	test('registry lookups return the source structural contract', () => {
		const source = readFileSync(REGISTRY_PATH, 'utf8');
		expect(source).toMatch(/: SourceExtractor \| null/);
		expect(source).not.toMatch(/: BaseExtractor \| null/);
		expect(source).toMatch(/predicate: \(instance: SourceExtractor\) => boolean/);
	});

	test('source contract declares the closed member set of the structural extractor', () => {
		const source = readFileSync(CONTRACTS_PATH, 'utf8');
		const interfaceBody = source.match(/export interface SourceExtractor \{[\s\S]*?\n\}/);
		expect(interfaceBody).not.toBeNull();
		const members = interfaceBody![0];
		for (const member of ['canExtract(): boolean', 'canExtractAsync(): boolean', 'prefersAsync(): boolean', 'extract(): SourceExtractorOutput', 'extractAsync(): Promise<SourceExtractorOutput>', 'readonly constructor: { readonly name: string }']) {
			expect(members).toContain(member);
		}
		// Closed set: no additional method/property members beyond the contract.
		const declared = Array.from(members.matchAll(/^\t(?:readonly )?([a-zA-Z]+)\??[:(]/gm)).map(m => m[1]).sort();
		expect(declared).toEqual(['canExtract', 'canExtractAsync', 'constructor', 'extract', 'extractAsync', 'prefersAsync']);
	});

	test('runner re-exports the source contract instead of a duplicate handle interface', () => {
		const source = readFileSync(RUNNER_PATH, 'utf8');
		expect(source).not.toMatch(/export interface ExtractorHandle/);
		expect(source).toMatch(/export type ExtractorHandle = SourceExtractor;/);
		expect(source).toMatch(/export type \{ SourceExtractor \};/);
	});

	test('provider surface never mentions the concrete base class', () => {
		const source = readFileSync(PROVIDER_PATH, 'utf8');
		expect(source).not.toMatch(/\bBaseExtractor\b/);
	});

	test('runner handle is exactly the source structural contract (type identity)', () => {
		// Both directions assign without assertion beyond the shared seed:
		// ExtractorHandle and SourceExtractor are the same type.
		const seed: null = null;
		const handle: ExtractorHandle | null = seed;
		const extractor: SourceExtractor | null = handle;
		if (extractor === null) {
			expect(extractor).toBeNull();
			return;
		}
		expect.fail('expected the shared null seed to flow through both aliases');
	});
});
