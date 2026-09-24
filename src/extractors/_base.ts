import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';

/**
 * Controlled re-export of the source-owned options contract
 * (RFC-6201 Story B/D registry structural boundary increment): there is a
 * single options contract, owned by `src/sources/contracts.ts`. The legacy
 * name stays importable by concrete extractors only; new code must use
 * `SourceExtractorOptions` from the source contract module.
 */
export type ExtractorOptions = SourceExtractorOptions;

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
	abstract extract(): SourceExtractorOutput;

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

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}
