import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document. It is not a
 * subclass of the legacy base (`src/extractors/_base.ts`), a base clone,
 * or a compatibility adapter.
 */
export class WikipediaExtractor {
	private document: Document;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
	}

	canExtract(): boolean {
		return this.document.querySelector('#mw-content-text') !== null;
	}

	extract(): SourceExtractorOutput {
		const ogTitle = this.document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
		const title = ogTitle.replace(/\s*[-–—]\s*Wikipedia\s*$/, '') || ogTitle;

		return {
			content: '',
			contentHtml: '',
			contentSelector: '#mw-content-text',
			variables: {
				title,
				author: 'Wikipedia',
				site: 'Wikipedia',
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
