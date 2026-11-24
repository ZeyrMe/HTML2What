import { LEETCODE_RULE } from '../rules/built-in';
import { resolveSiteRules } from '../rules/match';
import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document. It is not a
 * subclass of the legacy base, a base clone,
 * or a compatibility adapter.
 */
export class LeetCodeExtractor {
	private document: Document;
	private readonly contentSelector: string | undefined;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
		this.contentSelector = resolveSiteRules([LEETCODE_RULE], url, selector => document.querySelector(selector) !== null).contentSelector;
	}

	canExtract(): boolean {
		return this.contentSelector !== undefined;
	}

	extract(): SourceExtractorOutput {
		const ogTitle = this.document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
		const title = ogTitle.replace(/\s*[-–—]\s*LeetCode\s*$/, '') || ogTitle;

		return {
			contentHtml: '',
			contentSelector: this.contentSelector ?? '',
			variables: {
				title,
				site: 'LeetCode',
			},
		};
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}
