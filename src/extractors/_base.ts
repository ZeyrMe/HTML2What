import { ExtractorResult, ExtractorVariables, ExtractedContent } from '../types/extractors';

export interface ExtractorOptions {
	includeReplies?: boolean | 'extractors';
	language?: string;
	fetch?: typeof globalThis.fetch;
}

export abstract class BaseExtractor {
	protected document: Document;
	protected url: string;
	protected schemaOrgData?: unknown;
	protected options: ExtractorOptions;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: ExtractorOptions) {
		this.document = document;
		this.url = url;
		this.schemaOrgData = schemaOrgData;
		this.options = options || {};
	}

	protected get fetch(): typeof globalThis.fetch {
		const fn = this.options.fetch || globalThis.fetch;
		return fn.bind(globalThis);
	}

	get sourceDocument(): Document {
		return this.document;
	}

	get extractorOptions(): Readonly<ExtractorOptions> {
		return this.options;
	}

	get schemaData(): unknown {
		return this.schemaOrgData;
	}

	abstract canExtract(): boolean;
	abstract extract(): ExtractorResult;

	/**
	 * Generate a title from the post description text, falling back to
	 * "Post by {author}" if the description is empty.
	 */
	protected postTitle(author: string, site: string): string {
		return `Post by ${author} on ${site}`;
	}

	canExtractAsync(): boolean {
		return false;
	}

	/**
	 * When true, parseAsync() will prefer extractAsync() over extract(),
	 * even if sync extraction produces content. Use this when the async
	 * path provides strictly better results (e.g. YouTube transcripts).
	 */
	prefersAsync(): boolean {
		return false;
	}

	async extractAsync(): Promise<ExtractorResult> {
		return this.extract();
	}
}
