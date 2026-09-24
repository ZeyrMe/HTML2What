import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document. It is not a
 * subclass of the legacy base (`src/extractors/_base.ts`), a base clone,
 * or a compatibility adapter.
 */
export class LeetCodeExtractor {
	private document: Document;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
	}

	canExtract(): boolean {
		return this.document.querySelector('[data-track-load="description_content"]') !== null;
	}

	extract(): SourceExtractorOutput {
		const ogTitle = this.document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
		const title = ogTitle.replace(/\s*[-–—]\s*LeetCode\s*$/, '') || ogTitle;

		return {
			content: '',
			contentHtml: '',
			contentSelector: '[data-track-load="description_content"]',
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
