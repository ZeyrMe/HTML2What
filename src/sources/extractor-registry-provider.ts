/**
 * Source-owned extractor registry provider.
 *
 * This is the single module inside `src/sources` that owns the concrete
 * `ExtractorRegistry` dependency (`src/extractor-registry.ts`, and
 * transitively every concrete site extractor it registers). The extractor
 * execution contracts/runners in `./execution` consume only this
 * provider's stable forwarding surface; they must not import the concrete
 * registry directly (enforced by a static boundary test).
 *
 * Every forwarder dereferences the registry static method at call time, so
 * tests that `vi.spyOn(ExtractorRegistry, 'findExtractor' | ...) keep
 * intercepting these calls unchanged.
 */

import { ExtractorRegistry } from '../extractor-registry';
import type { SourceExtractorOptions } from './contracts';
import type { ExtractorHandle } from './execution';

/**
 * Stable lookup surface over the concrete extractor registry.
 *
 * `execution` programs against this shape (and its default instance below)
 * only; swapping in an injected registry for tests or a future replacement
 * is a matter of supplying another implementation.
 */
export interface SourceExtractorRegistryProvider {
	findExtractor(
		document: Document,
		url: string,
		schemaOrgData?: unknown,
		options?: SourceExtractorOptions
	): ExtractorHandle | null;
	findAsyncExtractor(
		document: Document,
		url: string,
		schemaOrgData?: unknown,
		options?: SourceExtractorOptions
	): ExtractorHandle | null;
	findPreferredAsyncExtractor(
		document: Document,
		url: string,
		schemaOrgData?: unknown,
		options?: SourceExtractorOptions
	): ExtractorHandle | null;
}

/** Default provider backed by the concrete `ExtractorRegistry`. */
export const sourceExtractorRegistryProvider: SourceExtractorRegistryProvider = {
	findExtractor(document, url, schemaOrgData, options) {
		return ExtractorRegistry.findExtractor(document, url, schemaOrgData, options);
	},
	findAsyncExtractor(document, url, schemaOrgData, options) {
		return ExtractorRegistry.findAsyncExtractor(document, url, schemaOrgData, options);
	},
	findPreferredAsyncExtractor(document, url, schemaOrgData, options) {
		return ExtractorRegistry.findPreferredAsyncExtractor(document, url, schemaOrgData, options);
	}
};
