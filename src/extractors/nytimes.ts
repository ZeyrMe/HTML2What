import type {
	SourceExtractorOptions,
	SourceExtractorOutput,
} from '../sources/contracts';
import { parseHTML } from '../utils/dom';
import { getPath, isRecord } from '../utils/unknown';

const INJECTED_ATTR = 'data-defuddle-nyt';

interface NytArticle {
	headline?: { default?: string };
	summary?: string;
	firstPublished?: string;
	bylines?: Array<{
		creators?: Array<{
			displayName?: string;
		}>;
	}>;
	sprinkledBody?: NytBody;
	body?: NytBody;
}

interface NytBody {
	content?: NytBlock[];
}

type NytBlock =
	| NytParagraphBlock
	| NytImageBlock
	| NytHeadingBlock
	| NytHeaderBlock
	| NytDropzone
	| NytGenericBlock;

interface NytTextInline {
	__typename: string;
	text?: string;
	formats?: Array<{ __typename: string; url?: string }>;
}

interface NytParagraphBlock {
	__typename: 'ParagraphBlock';
	content?: NytTextInline[];
}

interface NytImageBlock {
	__typename: 'ImageBlock';
	media?: {
		altText?: string;
		caption?: {
			text?: string;
		};
		credit?: string;
		crops?: Array<{
			renditions?: Array<{
				name?: string;
				url?: string;
				width?: number;
				height?: number;
			}>;
		}>;
	};
}

interface NytHeadingBlock {
	__typename: 'Heading2Block' | 'Heading3Block' | 'Heading4Block';
	content?: NytTextInline[];
}

interface NytHeaderBlock {
	__typename: 'HeaderBasicBlock';
}

interface NytDropzone {
	__typename: 'Dropzone';
}

interface NytGenericBlock {
	__typename: string;
	content?: NytTextInline[];
}

function isOptionalString(value: unknown): value is string | undefined {
	return value === undefined || typeof value === 'string';
}

function isNytInline(value: unknown): value is NytTextInline {
	if (!isRecord(value) || typeof value.__typename !== 'string' || !isOptionalString(value.text)) return false;
	return value.formats === undefined || (Array.isArray(value.formats) && value.formats.every(format =>
		isRecord(format) && typeof format.__typename === 'string' && isOptionalString(format.url)
	));
}

function isNytBlock(value: unknown): value is NytBlock {
	if (!isRecord(value) || typeof value.__typename !== 'string') return false;
	if (value.content !== undefined && (!Array.isArray(value.content) || !value.content.every(isNytInline))) return false;
	if (value.media === undefined) return true;
	if (!isRecord(value.media)) return false;
	const media = value.media;
	if (!isOptionalString(media.altText) || !isOptionalString(media.credit)) return false;
	if (media.caption !== undefined && (!isRecord(media.caption) || !isOptionalString(media.caption.text))) return false;
	return media.crops === undefined || (Array.isArray(media.crops) && media.crops.every(crop => {
		if (!isRecord(crop)) return false;
		return crop.renditions === undefined || (Array.isArray(crop.renditions) && crop.renditions.every(rendition =>
			isRecord(rendition)
			&& isOptionalString(rendition.name)
			&& isOptionalString(rendition.url)
			&& (rendition.width === undefined || typeof rendition.width === 'number')
			&& (rendition.height === undefined || typeof rendition.height === 'number')
		));
	}));
}

function isNytBody(value: unknown): value is NytBody {
	return isRecord(value) && (value.content === undefined || (Array.isArray(value.content) && value.content.every(isNytBlock)));
}

function isNytArticle(value: unknown): value is NytArticle {
	if (!isRecord(value)) return false;
	if (!isOptionalString(value.summary) || !isOptionalString(value.firstPublished)) return false;
	if (value.headline !== undefined && (!isRecord(value.headline) || !isOptionalString(value.headline.default))) return false;
	if (value.sprinkledBody !== undefined && !isNytBody(value.sprinkledBody)) return false;
	if (value.body !== undefined && !isNytBody(value.body)) return false;
	return value.bylines === undefined || (Array.isArray(value.bylines) && value.bylines.every(byline => {
		if (!isRecord(byline)) return false;
		return byline.creators === undefined || (Array.isArray(byline.creators) && byline.creators.every(creator =>
			isRecord(creator) && isOptionalString(creator.displayName)
		));
	}));
}

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document. The historical
 * constructor shape is preserved: `schemaOrgData`, `options` and `url` are
 * still accepted but not stored, since no current behavior reads them. It
 * is not a subclass of the legacy base (`src/extractors/_base.ts`), a base
 * clone, or a compatibility adapter.
 */
export class NytimesExtractor {
	private document: Document;
	private preloadedData: NytArticle | null = null;
	private contentSelector: string | null = null;

	constructor(document: Document, _url: string, _schemaOrgData?: unknown, _options?: SourceExtractorOptions) {
		this.document = document;
		this.preloadedData = this.extractPreloadData();

		if (this.preloadedData) {
			const body = this.preloadedData.sprinkledBody || this.preloadedData.body;
			if (body?.content?.length) {
				// Inject rendered content into the document for the pipeline
				const existing = document.querySelector(`[${INJECTED_ATTR}]`);
				if (!existing) {
					const wrapper = document.createElement('div');
					wrapper.setAttribute(INJECTED_ATTR, '');
					wrapper.appendChild(parseHTML(document, this.renderBlocks(body.content)));
					document.body.appendChild(wrapper);
				}
				this.contentSelector = `[${INJECTED_ATTR}]`;
			}
		}
	}

	canExtract(): boolean {
		return this.contentSelector !== null;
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

	extract(): SourceExtractorOutput {
		const article = this.preloadedData;
		const contentSelector = this.contentSelector;
		if (!article || !contentSelector) {
			throw new Error('New York Times extractor is missing preloaded article data');
		}

		const title = article.headline?.default || '';
		const authors = (article.bylines?.[0]?.creators || [])
			.map(c => c.displayName)
			.filter(Boolean)
			.join(', ');
		const published = article.firstPublished || '';
		const description = article.summary || '';

		return {
			content: '',
			contentHtml: '',
			contentSelector,
			variables: {
				title,
				author: authors,
				published,
				description,
			},
		};
	}

	private extractPreloadData(): NytArticle | null {
		const scripts = this.document.querySelectorAll('script:not([src])');
		for (const script of scripts) {
			const text = script.textContent || '';
			if (!text.includes('window.__preloadedData')) continue;

			const match = text.match(/window\.__preloadedData\s*=\s*({[\s\S]+})\s*;?\s*$/);
			if (!match) continue;

			try {
				// NYT JSON contains JS `undefined` values — replace with null
				const raw = match[1]?.replace(/(?<=:)undefined(?=[,}\]])/g, 'null');
				if (!raw) continue;
				const data: unknown = JSON.parse(raw);
				const article = getPath(data, ['initialData', 'data', 'article']);
				return isNytArticle(article) ? article : null;
			} catch {
				return null;
			}
		}
		return null;
	}

	private renderBlocks(blocks: NytBlock[]): string {
		const parts: string[] = [];

		for (const block of blocks) {
			switch (block.__typename) {
				case 'ParagraphBlock':
					parts.push(`<p>${this.renderInlines((block as NytParagraphBlock).content)}</p>`);
					break;

				case 'Heading2Block':
					parts.push(`<h2>${this.renderInlines((block as NytHeadingBlock).content)}</h2>`);
					break;

				case 'Heading3Block':
					parts.push(`<h3>${this.renderInlines((block as NytHeadingBlock).content)}</h3>`);
					break;

				case 'Heading4Block':
					parts.push(`<h4>${this.renderInlines((block as NytHeadingBlock).content)}</h4>`);
					break;

				case 'ImageBlock': {
					const img = block as NytImageBlock;
					const media = img.media;
					if (!media) break;

					const src = this.getBestImageUrl(media);
					if (!src) break;

					const alt = this.escapeAttr(media.altText || media.caption?.text || '');
					const caption = media.caption?.text || '';
					const credit = media.credit || '';
					const figcaptionParts = [caption, credit].filter(Boolean);

					if (figcaptionParts.length) {
						parts.push(
							`<figure>` +
							`<img src="${this.escapeAttr(src)}" alt="${alt}">` +
							`<figcaption>${this.escapeHtml(figcaptionParts.join(' '))}</figcaption>` +
							`</figure>`
						);
					} else {
						parts.push(`<img src="${this.escapeAttr(src)}" alt="${alt}">`);
					}
					break;
				}

				case 'HeaderBasicBlock':
				case 'Dropzone':
					// Skip structural blocks
					break;

				default: {
					// Handle unknown blocks that have inline content
					const generic = block as NytGenericBlock;
					if (generic.content?.length) {
						parts.push(`<p>${this.renderInlines(generic.content)}</p>`);
					}
					break;
				}
			}
		}

		return parts.join('\n');
	}

	private renderInlines(inlines?: NytTextInline[]): string {
		if (!inlines) return '';

		return inlines.map(inline => {
			let text = this.escapeHtml(inline.text || '');
			if (!inline.formats?.length) return text;

			for (const fmt of inline.formats) {
				switch (fmt.__typename) {
					case 'BoldFormat':
						text = `<strong>${text}</strong>`;
						break;
					case 'ItalicFormat':
						text = `<em>${text}</em>`;
						break;
					case 'LinkFormat':
						if (fmt.url) {
							text = `<a href="${this.escapeAttr(fmt.url)}">${text}</a>`;
						}
						break;
				}
			}

			return text;
		}).join('');
	}

	private getBestImageUrl(media?: NytImageBlock['media']): string | null {
		const crops = media?.crops;
		if (!crops?.length) return null;

		// Prefer superJumbo > jumbo > articleLarge
		const preferred = ['superJumbo', 'jumbo', 'articleLarge'];

		for (const name of preferred) {
			for (const crop of crops) {
				const rendition = crop.renditions?.find(
					(r: { name?: string; url?: string }) => r.name === name
				);
				if (rendition?.url) return rendition.url;
			}
		}

		// Fall back to any rendition with a URL
		for (const crop of crops) {
			const firstRendition = crop.renditions?.[0];
			if (firstRendition?.url) {
				return firstRendition.url;
			}
		}

		return null;
	}

	private escapeHtml(text: string): string {
		return text
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	}

	private escapeAttr(text: string): string {
		return text
			.replace(/&/g, '&amp;')
			.replace(/"/g, '&quot;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	}
}
