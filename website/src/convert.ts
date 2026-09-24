import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { Defuddle } from '../../src/defuddle';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';
import { countWords } from '../../src/utils';
import { buildFrontmatter } from '../../src/frontmatter';
import { getInitialUA, fetchPage, extractRawMarkdown, cleanMarkdownContent, BOT_UA, DEFAULT_UA, FETCH_TIMEOUT } from '../../src/fetch';
import type { DefuddleOptions, DefuddleResponse } from '../../src/types';
import type { MetadataClaim, MetadataClaimKey } from '../../src/profile/document';
import { getString } from '../../src/utils/unknown';

function createDefuddle(html: string, targetUrl: string, opts?: Partial<DefuddleOptions>) {
	const doc = parseLinkedomHTML(html, targetUrl);
	return new Defuddle(doc, { url: targetUrl, ...opts });
}

function defuddleHtml(html: string, targetUrl: string): DefuddleResponse {
	return createDefuddle(html, targetUrl).parse();
}

async function defuddleHtmlAsync(html: string, targetUrl: string, language?: string): Promise<DefuddleResponse> {
	return createDefuddle(html, targetUrl, { language }).parseAsync();
}

/**
 * RFC-6101 Story C: the worker's markdown target is the hard-fork `gfm`
 * exporter routed through the validated-Profile boundary. The legacy
 * Turndown renderer and the old `toMarkdown` response mutation are deleted;
 * this helper is pure — the response object is never mutated.
 */
export function htmlFragmentToMarkdown(html: string, url: string): string {
	const doc = parseLinkedomHTML('<!DOCTYPE html><html><body></body></html>', url);
	const built = buildValidatedContentProfile(doc, html);
	if (built.status !== 'success') return '';
	const outcome = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, built.profile, 'gfm', {
		common: { baseUrl: url }
	});
	return outcome.status === 'failure' ? '' : outcome.output;
}

function contentMarkdown(result: DefuddleResponse, targetUrl: string): string {
	return htmlFragmentToMarkdown(result.content, targetUrl);
}

export function parseHtml(html: string, url: string): DefuddleResponse & { contentHtml?: string } {
	const result = defuddleHtml(html, url);
	const contentHtml = result.content;
	return { ...result, content: contentMarkdown(result, url), contentHtml };
}

function isYouTubeUrl(url: string): boolean {
	try {
		const { hostname } = new URL(url);
		return hostname === 'youtube.com' || hostname === 'www.youtube.com' || hostname === 'youtu.be';
	} catch { return false; }
}

function getYouTubeVideoId(url: string): string {
	try {
		const u = new URL(url);
		if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('?')[0] || '';
		if (u.pathname.includes('/shorts/')) return u.pathname.split('/shorts/')[1]?.split('/')[0] || '';
		return u.searchParams.get('v') || '';
	} catch { return ''; }
}

function isRedditUrl(url: string): boolean {
	try {
		const { hostname } = new URL(url);
		return hostname === 'reddit.com' || hostname === 'www.reddit.com' || hostname === 'new.reddit.com';
	} catch { return false; }
}

/**
 * Fetch Reddit content via old.reddit.com to bypass bot verification pages.
 * Resolves /s/ share links by following redirects first.
 */
async function fetchRedditContent(targetUrl: string, language?: string): Promise<DefuddleResponse> {
	let resolvedUrl = targetUrl;

	if (/\/r\/[^/]+\/s\//.test(targetUrl)) {
		try {
			let url = targetUrl;
			for (let i = 0; i < 5; i++) {
				const response = await fetch(url, {
					redirect: 'manual',
					headers: { 'User-Agent': DEFAULT_UA },
					signal: AbortSignal.timeout(FETCH_TIMEOUT),
				});
				const location = response.headers.get('location');
				if (location && response.status >= 300 && response.status < 400) {
					url = new URL(location, url).href;
				} else {
					break;
				}
			}
			if (url !== targetUrl) resolvedUrl = url;
		} catch {
			// Resolution failed — try with original URL
		}
	}

	// RedditExtractor owns source selection — it tries old.reddit.com and falls
	// back to the Atom feed. Fetching the page here as well would spend a second
	// request on the same URL against a host that throttles hard, and hand the
	// extractor a login page to read metadata from.
	const minimalHtml = '<!DOCTYPE html><html><head><title>Reddit</title></head><body></body></html>';
	return defuddleHtmlAsync(minimalHtml, resolvedUrl, language);
}

/**
 * Fetch YouTube content without loading the watch page.
 * Uses oEmbed for metadata and the existing YoutubeExtractor (InnerTube API) for transcripts.
 * This avoids 429 rate-limiting that Cloudflare IPs receive from youtube.com.
 */
async function fetchYouTubeContent(targetUrl: string, language?: string): Promise<DefuddleResponse> {
	const videoId = getYouTubeVideoId(targetUrl);
	if (!videoId) throw new Error('Could not extract YouTube video ID');

	let title = '';
	let author = '';
	let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

	try {
		const oEmbedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;
		const resp = await fetch(oEmbedUrl, { signal: AbortSignal.timeout(4000) });
		if (resp.ok) {
			const data: unknown = await resp.json();
			title = getString(data, 'title') || '';
			author = getString(data, 'author_name') || '';
			thumbnailUrl = getString(data, 'thumbnail_url') || thumbnailUrl;
		}
	} catch {
		// oEmbed failed — proceed with empty metadata; transcript may still work
	}

	// Build minimal HTML with a schema.org VideoObject so YoutubeExtractor can read metadata
	const schemaOrg = JSON.stringify({
		'@context': 'https://schema.org',
		'@type': 'VideoObject',
		name: title,
		author,
		thumbnailUrl,
	});
	const pageTitle = title ? `${title} - YouTube` : 'YouTube';
	const minimalHtml = `<!DOCTYPE html><html><head><title>${pageTitle}</title><script type="application/ld+json">${schemaOrg}<\/script></head><body></body></html>`;

	return defuddleHtmlAsync(minimalHtml, targetUrl, language);
}

export async function convertToHtml(targetUrl: string, language?: string): Promise<DefuddleResponse> {
	if (isYouTubeUrl(targetUrl)) {
		return fetchYouTubeContent(targetUrl, language);
	}
	if (isRedditUrl(targetUrl)) {
		return fetchRedditContent(targetUrl, language);
	}

	const initialUA = getInitialUA(targetUrl);
	const html = await fetchPage(targetUrl, initialUA, language);
	let result = await defuddleHtmlAsync(html, targetUrl, language);

	if (result.wordCount === 0 && initialUA !== BOT_UA) {
		try {
			const botHtml = await fetchPage(targetUrl, BOT_UA, language);
			const botResult = await defuddleHtmlAsync(botHtml, targetUrl, language);
			if (botResult.wordCount > 0) {
				return botResult;
			}
		} catch {
			// Bot UA may be blocked — fall through to original result
		}
	}

	return result;
}

export async function convertToMarkdown(targetUrl: string, language?: string): Promise<DefuddleResponse> {
	// YouTube: bypass page fetch — use oEmbed + InnerTube API to avoid 429 rate-limiting
	if (isYouTubeUrl(targetUrl)) {
		const result = await fetchYouTubeContent(targetUrl, language);
		return { ...result, content: contentMarkdown(result, targetUrl) };
	}
	if (isRedditUrl(targetUrl)) {
		const result = await fetchRedditContent(targetUrl, language);
		return { ...result, content: contentMarkdown(result, targetUrl) };
	}

	const initialUA = getInitialUA(targetUrl);
	const html = await fetchPage(targetUrl, initialUA, language);
	let result = await defuddleHtmlAsync(html, targetUrl, language);

	// If no content was extracted, the page may be JS-rendered.
	// Retry with a bot UA — some sites serve pre-rendered content to bots.
	if (result.wordCount === 0 && initialUA !== BOT_UA) {
		try {
			const botHtml = await fetchPage(targetUrl, BOT_UA, language);

			// Check for raw markdown in the HTML before DOM parsing destroys
			// whitespace (e.g. tab-indented lists). Some sites like Obsidian
			// Publish embed raw markdown in a text node for bot UAs.
			const rawMarkdown = extractRawMarkdown(botHtml);
			if (rawMarkdown) {
				const botResult = await defuddleHtmlAsync(botHtml, targetUrl, language);
				const raw = cleanMarkdownContent(rawMarkdown);
				return { ...botResult, content: raw, wordCount: countWords(raw) };
			}
			const botResult = await defuddleHtmlAsync(botHtml, targetUrl, language);
			if (botResult.wordCount > 0) {
				return { ...botResult, content: contentMarkdown(botResult, targetUrl) };
			}
		} catch (e) {
			// Bot UA may be blocked — fall through to original result
		}
	}

	return { ...result, content: contentMarkdown(result, targetUrl) };
}

export function formatResponse(result: DefuddleResponse, sourceUrl: string): string {
	// RFC-6201 Story D: buildFrontmatter consumes canonical metadata claims;
	// adapt the legacy response fields into synthetic top-confidence claims.
	const claims: MetadataClaim[] = [];
	const push = (key: MetadataClaimKey, value: string | null | undefined) => {
		if (value) claims.push({ key, value, source: 'legacy-response', confidence: 1 });
	};
	push('title', result.title);
	push('author', result.author);
	push('site', result.site);
	push('published', result.published);
	push('language', result.language);
	push('description', result.description);
	return buildFrontmatter({ metadata: { claims } }, sourceUrl) + result.content;
}
