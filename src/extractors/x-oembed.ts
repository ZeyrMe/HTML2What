import { cancelResponse, readResponseJson } from '../utils/response';
import type { SourceExtractorOptions, SourceExtractorOutput } from '../sources/contracts';
import { parseHTML, serializeHTML, escapeHtml } from '../utils/dom';
import { buildContentHtml } from '../utils/comments';
import { hasBrowserLayout } from '../utils';
import { isRecord } from '../utils/unknown';

interface OembedResponse {
	html: string;
	author_name: string;
	author_url: string;
	provider_name: string;
}

interface FxTwitterMediaItem {
	type: string;
	id: string;
	url: string;
	width: number;
	height: number;
}

interface FxTwitterFacet {
	type: string;
	indices: [number, number];
	id?: string;
	display?: string;
	original?: string;
	replacement?: string;
	text?: string;
}

interface FxTwitterResponse {
	code: number;
	tweet: {
		text: string;
		raw_text?: {
			text: string;
			facets: FxTwitterFacet[];
		};
		author: {
			name: string;
			screen_name: string;
		};
		created_at?: string;
		media?: {
			all?: FxTwitterMediaItem[];
			photos?: FxTwitterMediaItem[];
		};
		article?: {
			title: string;
			preview_text: string;
			created_at?: string;
			cover_media?: {
				media_info?: {
					original_img_url?: string;
				};
			};
			content: {
				blocks: DraftBlock[];
				entityMap: DraftEntityMapEntry[];
			};
			media_entities?: FxTwitterArticleMediaEntity[];
		};
	};
}

type FxTwitterArticle = NonNullable<FxTwitterResponse['tweet']['article']>;

interface FxTwitterArticleMediaEntity {
	media_id: string;
	media_info: {
		__typename: string;
		original_img_url?: string;
		original_img_width?: number;
		original_img_height?: number;
		preview_image?: {
			original_img_url?: string;
		};
		variants?: {
			bit_rate?: number;
			content_type: string;
			url: string;
		}[];
	};
}

interface DraftBlock {
	key: string;
	text: string;
	type: string;
	inlineStyleRanges: { offset: number; length: number; style: string }[];
	entityRanges: { key: number; offset: number; length: number }[];
	data: {
		mentions?: { fromIndex: number; toIndex: number; text: string }[];
		urls?: { fromIndex: number; toIndex: number; text: string }[];
	};
}

interface DraftEntityMapEntry {
	key: string;
	value: {
		type: string;
		mutability: string;
		data: {
			url?: string;
			caption?: string;
			markdown?: string;
			mediaItems?: { mediaId: string }[];
		};
	};
}

interface Marker {
	offset: number;
	type: 'open' | 'close';
	tag: string;
}

function isOptionalString(value: unknown): value is string | undefined {
	return value === undefined || typeof value === 'string';
}

function isOptionalNumber(value: unknown): value is number | undefined {
	return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

function isOembedResponse(value: unknown): value is OembedResponse {
	return isRecord(value)
		&& typeof value.html === 'string'
		&& typeof value.author_name === 'string'
		&& typeof value.author_url === 'string'
		&& typeof value.provider_name === 'string';
}

function isFacet(value: unknown): value is FxTwitterFacet {
	return isRecord(value)
		&& typeof value.type === 'string'
		&& Array.isArray(value.indices)
		&& value.indices.length === 2
		&& value.indices.every(index => typeof index === 'number' && Number.isFinite(index))
		&& isOptionalString(value.id)
		&& isOptionalString(value.display)
		&& isOptionalString(value.original)
		&& isOptionalString(value.replacement)
		&& isOptionalString(value.text);
}

function isMediaItem(value: unknown): value is FxTwitterMediaItem {
	return isRecord(value)
		&& typeof value.type === 'string'
		&& typeof value.id === 'string'
		&& typeof value.url === 'string'
		&& typeof value.width === 'number'
		&& typeof value.height === 'number';
}

function isRange(value: unknown): value is { offset: number; length: number; style: string } {
	return isRecord(value)
		&& typeof value.offset === 'number'
		&& typeof value.length === 'number'
		&& typeof value.style === 'string';
}

function isEntityRange(value: unknown): value is { key: number; offset: number; length: number } {
	return isRecord(value)
		&& typeof value.key === 'number'
		&& typeof value.offset === 'number'
		&& typeof value.length === 'number';
}

function isTextRange(value: unknown): value is { fromIndex: number; toIndex: number; text: string } {
	return isRecord(value)
		&& typeof value.fromIndex === 'number'
		&& typeof value.toIndex === 'number'
		&& typeof value.text === 'string';
}

function isDraftBlock(value: unknown): value is DraftBlock {
	if (!isRecord(value)
		|| typeof value.key !== 'string'
		|| typeof value.text !== 'string'
		|| typeof value.type !== 'string'
		|| !Array.isArray(value.inlineStyleRanges)
		|| !value.inlineStyleRanges.every(isRange)
		|| !Array.isArray(value.entityRanges)
		|| !value.entityRanges.every(isEntityRange)
		|| !isRecord(value.data)) return false;
	return (value.data.mentions === undefined || (Array.isArray(value.data.mentions) && value.data.mentions.every(isTextRange)))
		&& (value.data.urls === undefined || (Array.isArray(value.data.urls) && value.data.urls.every(isTextRange)));
}

function isEntityMapEntry(value: unknown): value is DraftEntityMapEntry {
	if (!isRecord(value) || typeof value.key !== 'string' || !isRecord(value.value) || !isRecord(value.value.data)) return false;
	const data = value.value.data;
	return typeof value.value.type === 'string'
		&& typeof value.value.mutability === 'string'
		&& isOptionalString(data.url)
		&& isOptionalString(data.caption)
		&& isOptionalString(data.markdown)
		&& (data.mediaItems === undefined || (Array.isArray(data.mediaItems) && data.mediaItems.every(item =>
			isRecord(item) && typeof item.mediaId === 'string'
		)));
}

function isArticleMediaEntity(value: unknown): value is FxTwitterArticleMediaEntity {
	if (!isRecord(value) || typeof value.media_id !== 'string' || !isRecord(value.media_info)) return false;
	const info = value.media_info;
	return typeof info.__typename === 'string'
		&& isOptionalString(info.original_img_url)
		&& isOptionalNumber(info.original_img_width)
		&& isOptionalNumber(info.original_img_height)
		&& (info.preview_image === undefined || (isRecord(info.preview_image) && isOptionalString(info.preview_image.original_img_url)))
		&& (info.variants === undefined || (Array.isArray(info.variants) && info.variants.every(variant =>
			isRecord(variant)
			&& isOptionalNumber(variant.bit_rate)
			&& typeof variant.content_type === 'string'
			&& typeof variant.url === 'string'
		)));
}

function isFxTwitterResponse(value: unknown): value is FxTwitterResponse {
	if (!isRecord(value) || typeof value.code !== 'number' || !isRecord(value.tweet)) return false;
	const tweet = value.tweet;
	if (typeof tweet.text !== 'string' || !isRecord(tweet.author)
		|| typeof tweet.author.name !== 'string' || typeof tweet.author.screen_name !== 'string'
		|| !isOptionalString(tweet.created_at)) return false;
	if (tweet.raw_text !== undefined && (!isRecord(tweet.raw_text)
		|| typeof tweet.raw_text.text !== 'string'
		|| !Array.isArray(tweet.raw_text.facets)
		|| !tweet.raw_text.facets.every(isFacet))) return false;
	if (tweet.media !== undefined && (!isRecord(tweet.media)
		|| (tweet.media.all !== undefined && (!Array.isArray(tweet.media.all) || !tweet.media.all.every(isMediaItem)))
		|| (tweet.media.photos !== undefined && (!Array.isArray(tweet.media.photos) || !tweet.media.photos.every(isMediaItem))))) return false;
	if (tweet.article === undefined) return true;
	if (!isRecord(tweet.article)
		|| typeof tweet.article.title !== 'string'
		|| typeof tweet.article.preview_text !== 'string'
		|| !isOptionalString(tweet.article.created_at)
		|| !isRecord(tweet.article.content)
		|| !Array.isArray(tweet.article.content.blocks)
		|| !tweet.article.content.blocks.every(isDraftBlock)
		|| !Array.isArray(tweet.article.content.entityMap)
		|| !tweet.article.content.entityMap.every(isEntityMapEntry)) return false;
	if (tweet.article.cover_media !== undefined && (!isRecord(tweet.article.cover_media)
		|| (tweet.article.cover_media.media_info !== undefined && (!isRecord(tweet.article.cover_media.media_info)
			|| !isOptionalString(tweet.article.cover_media.media_info.original_img_url))))) return false;
	return tweet.article.media_entities === undefined
		|| (Array.isArray(tweet.article.media_entities) && tweet.article.media_entities.every(isArticleMediaEntity));
}

/**
 * RFC-6201 incremental migration: this extractor implements the closed
 * `SourceExtractor` structural contract (src/sources/contracts.ts) directly
 * and owns only the context it needs — the working document, the effective
 * URL, and the runner options. It is not a subclass of the legacy base
 *, a base clone, or a compatibility adapter.
 */
export class XOembedExtractor {
	private document: Document;
	private url: string;
	private schemaOrgData?: unknown;
	private options: SourceExtractorOptions;

	constructor(document: Document, url: string, schemaOrgData?: unknown, options?: SourceExtractorOptions) {
		this.document = document;
		this.url = url;
		this.schemaOrgData = schemaOrgData;
		this.options = options || {};
	}

	/** Fetch through caller-injected fetch or the platform default. */
	private get fetch(): typeof globalThis.fetch {
		const fn = this.options.fetch || globalThis.fetch;
		return fn.bind(globalThis);
	}

	/** Title for the post, falling back to the author form. */
	private postTitle(author: string, site: string): string {
		return `Post by ${author} on ${site}`;
	}

	canExtract(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		return {
			contentHtml: '',
		};
	}

	canExtractAsync(): boolean {
		return /\/(status|article)\/\d+/.test(this.url);
	}

	prefersAsync(): boolean {
		// If the page DOM already contains rendered tweets, the sync DOM-based
		// TwitterExtractor produces strictly richer output (the full thread plus
		// replies) than oEmbed/FxTwitter, which return only the single main
		// tweet. Defer to the DOM in that case, even when the document is
		// detached (e.g. a cloned/parsed document, where defaultView !== window,
		// as in a reader view). Only prefer the async network path when there is
		// no rendered tweet content to read — e.g. a server-side fetch of X's JS
		// shell.
		if (this.document.querySelector('article[data-testid="tweet"]')) {
			return false;
		}

		// Prefer async when not running in a browser window context.
		return !hasBrowserLayout(this.document);
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		// Try FxTwitter first — it has full tweet text and media
		const fxResult = await this.tryExtractFxTwitter();
		if (fxResult) {
			return fxResult;
		}

		// Fall back to oEmbed (truncates long tweets but always available)
		return this.extractOembed();
	}

	private async extractOembed(): Promise<SourceExtractorOutput> {
		const oembedUrl = `https://publish.twitter.com/oembed?url=${encodeURIComponent(this.url)}&omit_script=true`;
		const response = await this.fetch(oembedUrl, { signal: AbortSignal.timeout(10_000) });

		if (!response.ok) {
			await cancelResponse(response);
			throw new Error(`oEmbed request failed: ${response.status}`);
		}

		const data: unknown = await readResponseJson(response);
		if (!isOembedResponse(data)) throw new Error('Invalid oEmbed response');

		// Parse the oEmbed HTML to extract tweet text
		const div = this.document.createElement('div');
		div.appendChild(parseHTML(this.document, data.html));

		// The oEmbed HTML contains a <blockquote> with <p> tags for text
		// and an <a> tag for the date
		const blockquote = div.querySelector('blockquote');
		const paragraphs = blockquote?.querySelectorAll('p') || [];
		const tweetText = Array.from(paragraphs)
			.map(p => `<p>${serializeHTML(p)}</p>`)
			.join('\n');

		const handle = data.author_url
			? `@${data.author_url.split('/').pop()}`
			: '';

		const contentHtml = buildContentHtml('twitter', tweetText, '');

		const author = handle || data.author_name;
		const description = tweetText.replace(/<[^>]*>/g, '').trim().slice(0, 140).replace(/\s+/g, ' ');

		return {
			contentHtml: contentHtml,
			variables: {
				title: this.postTitle(author, 'X'),
				author,
				site: 'X (Twitter)',
				description,
			}
		};
	}

	private async tryExtractFxTwitter(): Promise<SourceExtractorOutput | null> {
		const match = this.url.match(/\/([a-zA-Z0-9_][a-zA-Z0-9_]{0,14})\/(status|article)\/(\d+)/);
		const username = match?.[1];
		const statusId = match?.[3];
		if (!username || !statusId) return null;

		try {
			const data = await this.fetchFxTwitter(username, statusId);
			// If it's an article, use the rich article renderer
			if (data.tweet?.article) {
				return this.buildArticleResult(data, data.tweet.article);
			}
			// Otherwise use the full tweet text from FxTwitter
			if (data.tweet?.text) {
				return this.buildTweetResult(data);
			}
			return null;
		} catch {
			return null;
		}
	}

	private async fetchFxTwitter(username: string, id: string): Promise<FxTwitterResponse> {
		const apiUrl = `https://api.fxtwitter.com/${username}/status/${id}`;
		const response = await this.fetch(apiUrl, {
			signal: AbortSignal.timeout(10_000),
			headers: {
				'User-Agent': 'Mozilla/5.0 (compatible; Defuddle/1.0; +https://defuddle.md)',
			},
		});

		if (!response.ok) {
			await cancelResponse(response);
			throw new Error(`FxTwitter API request failed: ${response.status}`);
		}

		const data: unknown = await readResponseJson(response);
		if (!isFxTwitterResponse(data)) throw new Error('Invalid FxTwitter response');
		return data;
	}

	private toDateString(dateStr?: string): string | undefined {
		if (!dateStr) return undefined;
		try {
			return new Date(dateStr).toISOString().split('T')[0];
		} catch {
			return undefined;
		}
	}

	private buildArticleResult(data: FxTwitterResponse, article: FxTwitterArticle): SourceExtractorOutput {
		const { blocks, entityMap } = article.content;
		const mediaEntities = article.media_entities || [];
		const contentHtml = this.renderArticle(blocks, entityMap, article.cover_media, mediaEntities);
		const handle = `@${data.tweet.author.screen_name}`;
		const published = this.toDateString(article.created_at) ?? this.toDateString(data.tweet.created_at);

		return {
			contentHtml,
			variables: {
				title: article.title,
				author: handle,
				site: 'X (Twitter)',
				description: article.preview_text,
				...(published && { published }),
			}
		};
	}

	private buildTweetResult(data: FxTwitterResponse): SourceExtractorOutput {
		const tweet = data.tweet;
		const handle = `@${tweet.author.screen_name}`;
		const postContent = this.renderTweet(tweet);
		const contentHtml = buildContentHtml('twitter', postContent, '');
		const published = this.toDateString(tweet.created_at);
		const description = (tweet.text || '').trim().slice(0, 140).replace(/\s+/g, ' ');

		return {
			contentHtml,
			variables: {
				title: this.postTitle(handle, 'X'),
				author: handle,
				site: 'X (Twitter)',
				description,
				...(published && { published }),
			}
		};
	}

	/**
	 * Convert a Unicode code-point index to a UTF-16 code-unit offset.
	 * FxTwitter facet indices count code points (emoji = 1) but JavaScript
	 * string operations (indexOf, slice, .length) use UTF-16 code units
	 * where surrogate-pair emoji count as 2.
	 */
	private codePointToUtf16Index(text: string, codePointIndex: number): number {
		let utf16Index = 0;
		let cpCount = 0;
		for (const char of text) {
			if (cpCount >= codePointIndex) break;
			utf16Index += char.length;
			cpCount += 1;
		}
		return utf16Index;
	}

	/**
	 * Adjust FxTwitter facet indices from code-point space to UTF-16 code-unit
	 * space so they match JavaScript string offsets. When the text contains no
	 * surrogate pairs the indices are unchanged.
	 */
	private adjustFacetIndicesToUtf16(text: string, facets: FxTwitterFacet[]): FxTwitterFacet[] {
		if (facets.length === 0) return facets;

		// Fast path: no surrogate pairs means code points == UTF-16 code units
		if (!/[\uD800-\uDBFF]/.test(text)) return facets;

		return facets.map(facet => {
			const [fStart, fEnd] = facet.indices;
			return {
				...facet,
				indices: [
					this.codePointToUtf16Index(text, fStart),
					this.codePointToUtf16Index(text, fEnd),
				] as [number, number],
			};
		});
	}

	private renderTweet(tweet: FxTwitterResponse['tweet']): string {
		const text = tweet.raw_text?.text || tweet.text;
		// Filter out media facets — FxTwitter already strips pic.twitter.com
		// links from the text, so media facet indices are stale
		const rawFacets = (tweet.raw_text?.facets || []).filter(f => f.type !== 'media');

		// Adjust facet indices from code-point to UTF-16 space — FxTwitter
		// counts emoji as single code points but JavaScript uses surrogate
		// pairs (2 UTF-16 code units per emoji).
		const facets = this.adjustFacetIndicesToUtf16(text, rawFacets);

		// Split text into paragraphs on double newlines
		const paragraphs = text.split(/\n\n+/);
		let offset = 0;
		const htmlParts: string[] = [];

		for (const para of paragraphs) {
			const paraStart = text.indexOf(para, offset);
			const paraEnd = paraStart + para.length;
			offset = paraEnd;

			// Check if this paragraph is a blockquote (starts with >)
			const isBlockquote = para.trimStart().startsWith('>');
			let paraText = isBlockquote ? para.trimStart().slice(1).trimStart() : para;
			const paraTextStart = isBlockquote
				? paraStart + (para.length - para.trimStart().length) + 1 + (para.trimStart().slice(1).length - para.trimStart().slice(1).trimStart().length)
				: paraStart;

			// Apply facets within this paragraph
			const rendered = this.applyFacets(paraText, paraTextStart, paraEnd, facets);

			// Handle line breaks within paragraph
			const withBreaks = rendered.replace(/\n/g, '<br>');

			if (isBlockquote) {
				htmlParts.push(`<blockquote><p>${withBreaks}</p></blockquote>`);
			} else if (withBreaks.trim()) {
				htmlParts.push(`<p>${withBreaks}</p>`);
			}
		}

		// Append media images
		if (tweet.media?.photos) {
			for (const photo of tweet.media.photos) {
				htmlParts.push(`<img src="${escapeHtml(photo.url)}" alt="">`);
			}
		}

		return htmlParts.join('\n');
	}

	private applyMarkers(text: string, markers: Marker[]): string {
		if (markers.length === 0) {
			return escapeHtml(text);
		}

		markers.sort((a, b) => {
			if (a.offset !== b.offset) return a.offset - b.offset;
			if (a.type === 'close' && b.type === 'open') return -1;
			if (a.type === 'open' && b.type === 'close') return 1;
			return 0;
		});

		let result = '';
		let pos = 0;
		for (const marker of markers) {
			if (marker.offset > pos) {
				result += escapeHtml(text.slice(pos, marker.offset));
			}
			result += marker.tag;
			pos = marker.offset;
		}
		if (pos < text.length) {
			result += escapeHtml(text.slice(pos));
		}
		return result;
	}

	private applyFacets(text: string, textStart: number, textEnd: number, facets: FxTwitterFacet[]): string {
		const markers: Marker[] = [];

		for (const facet of facets) {
			const [fStart, fEnd] = facet.indices;
			if (fEnd <= textStart || fStart >= textEnd) continue;

			const relStart = Math.max(0, fStart - textStart);
			const relEnd = Math.min(text.length, fEnd - textStart);

			if (facet.type === 'italic') {
				markers.push({ offset: relStart, type: 'open', tag: '<em>' });
				markers.push({ offset: relEnd, type: 'close', tag: '</em>' });
			} else if (facet.type === 'mention' && facet.text) {
				const url = `https://x.com/${escapeHtml(facet.text)}`;
				markers.push({ offset: relStart, type: 'open', tag: `<a href="${url}">` });
				markers.push({ offset: relEnd, type: 'close', tag: '</a>' });
			} else if (facet.type === 'url' && facet.original) {
				const url = escapeHtml(facet.original);
				markers.push({ offset: relStart, type: 'open', tag: `<a href="${url}">` });
				markers.push({ offset: relEnd, type: 'close', tag: '</a>' });
			}
		}

		return this.applyMarkers(text, markers);
	}

	private renderArticle(
		blocks: DraftBlock[],
		entityMap: DraftEntityMapEntry[],
		coverMedia?: { media_info?: { original_img_url?: string } },
		mediaEntities?: FxTwitterArticleMediaEntity[]
	): string {
		const parts: string[] = [];

		// Add cover image if available
		if (coverMedia?.media_info?.original_img_url) {
			parts.push(`<img src="${escapeHtml(coverMedia.media_info.original_img_url)}" alt="Cover image">`);
		}

		let i = 0;
		while (i < blocks.length) {
			const block = blocks[i];
			if (!block) {
				i++;
				continue;
			}

			if (block.type === 'unordered-list-item') {
				// Group consecutive list items into a <ul>
				const items: string[] = [];
				while (i < blocks.length) {
					const listItem = blocks[i];
					if (!listItem || listItem.type !== 'unordered-list-item') break;
					items.push(`<li>${this.renderInlineContent(listItem, entityMap)}</li>`);
					i++;
				}
				parts.push(`<ul>${items.join('')}</ul>`);
				continue;
			}

			const html = this.renderBlock(block, entityMap, mediaEntities);
			if (html) {
				parts.push(html);
			}
			i++;
		}

		return `<article class="x-article">${parts.join('\n')}</article>`;
	}

	private renderBlock(block: DraftBlock, entityMap: DraftEntityMapEntry[], mediaEntities?: FxTwitterArticleMediaEntity[]): string {
		switch (block.type) {
			case 'unstyled': {
				if (!block.text.trim()) return '';
				return `<p>${this.renderInlineContent(block, entityMap)}</p>`;
			}
			case 'header-two':
				return `<h2>${this.renderInlineContent(block, entityMap)}</h2>`;
			case 'header-three':
				return `<h3>${this.renderInlineContent(block, entityMap)}</h3>`;
			case 'atomic':
				return this.renderAtomicBlock(block, entityMap, mediaEntities);
			default: {
				if (!block.text.trim()) return '';
				return `<p>${this.renderInlineContent(block, entityMap)}</p>`;
			}
		}
	}

	private renderAtomicBlock(block: DraftBlock, entityMap: DraftEntityMapEntry[], mediaEntities?: FxTwitterArticleMediaEntity[]): string {
		if (block.entityRanges.length === 0) return '';

		const firstRange = block.entityRanges[0];
		if (!firstRange) return '';
		const entityEntry = entityMap.find(e => e.key === String(firstRange.key));
		if (!entityEntry) return '';

		const entity = entityEntry.value;

		switch (entity.type) {
			case 'MEDIA': {
				const mediaItems = entity.data.mediaItems || [];
				const caption = entity.data.caption;
				const images: string[] = [];

				for (const item of mediaItems) {
					const mediaEntity = mediaEntities?.find(e => String(e.media_id) === String(item.mediaId));
					if (!mediaEntity) continue;

					const info = mediaEntity.media_info;
					if (info.__typename === 'ApiImage' && info.original_img_url) {
						images.push(`<img src="${escapeHtml(info.original_img_url)}" alt="${caption ? escapeHtml(caption) : ''}">`);
					} else if (info.__typename === 'ApiVideo' && info.preview_image?.original_img_url) {
						const videoVariants = (info.variants || [])
							.filter(v => v.content_type === 'video/mp4' && v.bit_rate)
							.sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0));
						const videoUrl = videoVariants[0]?.url;
						const previewUrl = info.preview_image.original_img_url;
						if (videoUrl) {
							images.push(`<video src="${escapeHtml(videoUrl)}" poster="${escapeHtml(previewUrl)}" controls></video>`);
						} else {
							images.push(`<img src="${escapeHtml(previewUrl)}" alt="${caption ? escapeHtml(caption) : ''}">`);
						}
					}
				}

				if (images.length > 0 && caption) {
					return `<figure>${images.join('\n')}<figcaption>${escapeHtml(caption)}</figcaption></figure>`;
				} else if (images.length > 0) {
					return images.map(img => `<figure>${img}</figure>`).join('\n');
				} else if (caption) {
					return `<figure><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
				}
				return '';
			}
			case 'MARKDOWN': {
				const markdown = entity.data.markdown || '';
				// Strip the wrapping ```...``` fences
				const codeMatch = markdown.match(/^```(\w*)\n([\s\S]*?)\n?```$/);
				if (codeMatch) {
					const lang = codeMatch[1] || '';
					const code = codeMatch[2] || '';
					const langAttr = lang ? ` class="language-${escapeHtml(lang)}" data-lang="${escapeHtml(lang)}"` : '';
					return `<pre><code${langAttr}>${escapeHtml(code)}</code></pre>`;
				}
				return `<pre><code>${escapeHtml(markdown)}</code></pre>`;
			}
			default:
				return '';
		}
	}

	private renderInlineContent(block: DraftBlock, entityMap: DraftEntityMapEntry[]): string {
		const text = block.text;
		if (!text) return '';

		const markers: Marker[] = [];

		for (const range of block.inlineStyleRanges) {
			if (range.style === 'Bold') {
				markers.push({ offset: range.offset, type: 'open', tag: '<strong>' });
				markers.push({ offset: range.offset + range.length, type: 'close', tag: '</strong>' });
			}
		}

		for (const range of block.entityRanges) {
			const entityEntry = entityMap.find(e => e.key === String(range.key));
			if (entityEntry?.value.type === 'LINK' && entityEntry.value.data.url) {
				const url = escapeHtml(entityEntry.value.data.url);
				markers.push({ offset: range.offset, type: 'open', tag: `<a href="${url}">` });
				markers.push({ offset: range.offset + range.length, type: 'close', tag: '</a>' });
			}
		}

		if (block.data?.mentions) {
			for (const mention of block.data.mentions) {
				const url = `https://x.com/${escapeHtml(mention.text)}`;
				markers.push({ offset: mention.fromIndex, type: 'open', tag: `<a href="${url}">` });
				markers.push({ offset: mention.toIndex, type: 'close', tag: '</a>' });
			}
		}

		if (block.data?.urls) {
			for (const urlData of block.data.urls) {
				const url = escapeHtml(urlData.text);
				markers.push({ offset: urlData.fromIndex, type: 'open', tag: `<a href="${url}">` });
				markers.push({ offset: urlData.toIndex, type: 'close', tag: '</a>' });
			}
		}

		return this.applyMarkers(text, markers);
	}

}
