export interface ExtractionMetadata {
	title: string;
	description: string;
	domain: string;
	favicon: string;
	image: string;
	language: string;
	parseTime: number;
	published: string;
	author: string;
	site: string;
	schemaOrgData: unknown;
	wordCount: number;
}

export interface MetaTagItem {
	name?: string | null;
	property?: string | null;
	content: string | null;
}

/**
 * Credential-free removal summary (RFC-2203) — the canonical snapshot
 * entry produced by the removal diagnostics sink and carried by stage
 * observability. Structurally identical to `CanonicalStageRemoval`.
 */
export interface RemovalSnapshotEntry {
	readonly step: string;
	readonly selector?: string;
	readonly reason?: string;
	readonly text: string;
	/**
	 * Deterministic element path summary of the removed target
	 * (e.g. `html > body > div.sidebar`). Bounded and credential-free
	 * (RFC-2203 Story C).
	 */
	readonly path: string;
}

export interface ExtractionOptions {
	/** Resolved host rules use the DOM pipeline, preserving explicit selection. */
	domRules?: import('./rules/contracts').ResolvedSiteRules;

	/**
	 * Enable debug logging
	 * Defaults to false
	 */
	debug?: boolean;

	/**
	 * URL of the page being parsed
	 */
	url?: string;

	/**
	 * Convert output to Markdown
	 * Defaults to false
	 */
	markdown?: boolean;

	/**
	 * Include Markdown in the response
	 * Defaults to false
	 */
	separateMarkdown?: boolean;

	/**
	 * Remove elements matching exact selectors like ads, social buttons, etc
	 * Defaults to true
	 */
	removeExactSelectors?: boolean;

	/**
	 * Remove elements matching partial selectors like ads, social buttons, etc
	 * Defaults to true
	 */
	removePartialSelectors?: boolean;

	/**
	 * Remove images
	 * Defaults to false
	 */
	removeImages?: boolean;

	/**
	 * Internal-only runner capability knob (RFC-6201 source contract
	 * residual closeout): when `true`, the async source-extraction path
	 * (preferred async extractor and zero-word async fallback) is disabled
	 * for the request. This is NOT a public read option — the public and
	 * hard-fork entries reject the retired legacy async switch fail-closed —
	 * and it is consumed exclusively by `resolveSourceFallbackPolicy`
	 * (src/sources/fallback-policy.ts) as the canonical source policy input.
	 * Retained for internal hosts/tests that must run fully offline.
	 * Defaults to false
	 */
	disableAsyncSources?: boolean;

	/**
	 * Toggle hidden element removal
	 * Defaults to true
	 */
	removeHiddenElements?: boolean;

	/**
	 * Toggle content scoring/removal
	 * Defaults to true
	 */
	removeLowScoring?: boolean;

	/**
	 * Toggle small image removal
	 * Defaults to true
	 */
	removeSmallImages?: boolean;

	/**
	 * Toggle content-based pattern removal (read time, boilerplate, article cards)
	 * Defaults to true
	 */
	removeContentPatterns?: boolean;

	/**
	 * CSS selector to use as main content element, bypassing auto-detection
	 */
	contentSelector?: string;

	/**
	 * Preferred language for content extraction (BCP 47 tag, e.g. 'en', 'fr', 'ja')
	 * Used as Accept-Language header when fetching pages and to select
	 * transcript language tracks in extractors like YouTube
	 */
	language?: string;

	/**
	 * Include replies in extracted content
	 * - 'extractors' (default): include replies from site-specific extractors
	 *   (e.g. Reddit, GitHub, Hacker News, Twitter/X)
	 * - true: include all replies, including page comment sections
	 * - false: exclude all replies
	 */
	includeReplies?: boolean | 'extractors';

	/**
	 * Enable per-step profiling. Timings are returned in result.profile.
	 */
	profile?: boolean;

	/**
	 * Custom fetch function override. Used for all HTTP requests made during
	 * extraction (e.g. YouTube transcript API, Reddit comments).
	 * Useful in environments where the global fetch has restrictions
	 * (e.g. browser extensions that need to proxy requests).
	 */
	fetch?: typeof globalThis.fetch;
}
