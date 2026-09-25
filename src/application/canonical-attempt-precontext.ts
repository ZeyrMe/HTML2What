/**
 * RFC-6201 Story B: canonical attempt pre-context resolution as an explicit
 * application helper.
 *
 * The schema.org / meta-tags / metadata cache preparation and the
 * `removeImages` option handling that historically lived inline at the top of
 * the canonical attempt body (`runAttemptCanonical` on the application
 * session) moved here verbatim. The helper is a pure restructuring: same
 * order (schema.org first, meta tags second, metadata third, removeImages
 * last), same cache-hit semantics (a cached value is returned without
 * re-extraction; the schema.org cache is shared with the session getter),
 * same single extraction per kind per cache miss. Schema.org data must be
 * resolved before the pipeline runs (the schema.org recovery helper's
 * sanitized clone removes scripts); the metadata extraction consumes the
 * resolved schema.org data and meta tags with the attempt's merged URL.
 * All extraction runs on the caller-owned working document through the
 * injected host; no five-stage logic moves here.
 *
 * All session/DOM access flows through the injected host; the helper imports
 * no extraction session, extractor implementation, or public facade, and
 * adds no public API.
 */

import type { MetaTagItem } from '../types';
import type { ExtractionMetadataSnapshot } from './canonical-stage-metadata';

/**
 * Minimal explicit host surface the pre-context helper may touch.
 * Implemented by the session owner; the helper performs no other DOM or
 * session access.
 */
export interface CanonicalAttemptPrecontextHost {
	/** Session-cached schema.org data, if already extracted. */
	getCachedSchemaOrgData(): unknown;
	/** Persist the extracted schema.org data into the session cache. */
	cacheSchemaOrgData(data: unknown): void;
	/** Extract schema.org data from the working document. */
	extractSchemaOrgData(): unknown;
	/** Session-cached meta tags, if already collected. */
	getCachedMetaTags(): MetaTagItem[] | undefined;
	/** Persist the collected meta tags into the session cache. */
	cacheMetaTags(tags: MetaTagItem[]): void;
	/** Collect meta tags from the working document. */
	collectMetaTags(): MetaTagItem[];
	/** Session-cached incumbent metadata, if already extracted. */
	getCachedMetadata(): ExtractionMetadataSnapshot | undefined;
	/** Persist the extracted metadata into the session cache. */
	cacheMetadata(metadata: ExtractionMetadataSnapshot): void;
	/**
	 * Extract incumbent metadata from the working document over the resolved
	 * schema.org data and meta tags (the attempt's merged URL is owned by
	 * the host binding).
	 */
	extractMetadata(schemaOrgData: unknown, pageMetaTags: MetaTagItem[]): ExtractionMetadataSnapshot;
	/** Whether the merged attempt options request image removal. */
	shouldRemoveImages(): boolean;
	/** Remove images from the working document. */
	removeImages(): void;
}

/** Attempt pre-context resolved for one canonical attempt. */
export interface CanonicalAttemptPrecontext {
	/** Schema.org data resolved (and cached) before the pipeline runs. */
	readonly schemaOrgData: unknown;
	/** Meta tags resolved (and cached) across attempts. */
	readonly pageMetaTags: MetaTagItem[];
	/** Incumbent metadata resolved (and cached) across attempts. */
	readonly metadata: ExtractionMetadataSnapshot;
}

/**
 * Resolve the attempt pre-context, populating the session caches on first
 * use: schema.org data first (must precede the pipeline — the schema.org
 * recovery helper's sanitized clone removes scripts), then meta tags, then
 * metadata, each extracted at most once per cache miss and never re-extracted
 * on a cache hit. Finally, if the merged attempt options request it, images
 * are removed from the working document. Same order and cache semantics as
 * the historical inline body.
 */
export function resolveCanonicalAttemptPrecontext(
	host: CanonicalAttemptPrecontextHost
): CanonicalAttemptPrecontext {
	let schemaOrgData = host.getCachedSchemaOrgData();
	if (!schemaOrgData) {
		schemaOrgData = host.extractSchemaOrgData();
		host.cacheSchemaOrgData(schemaOrgData);
	}
	let pageMetaTags = host.getCachedMetaTags();
	if (!pageMetaTags) {
		pageMetaTags = host.collectMetaTags();
		host.cacheMetaTags(pageMetaTags);
	}
	let metadata = host.getCachedMetadata();
	if (!metadata) {
		metadata = host.extractMetadata(schemaOrgData, pageMetaTags);
		host.cacheMetadata(metadata);
	}
	if (host.shouldRemoveImages()) {
		host.removeImages();
	}
	return { schemaOrgData, pageMetaTags, metadata };
}
