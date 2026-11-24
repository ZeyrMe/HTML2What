import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import { buildFrontmatter } from '../../src/frontmatter';
import { getInitialUA, fetchPage, extractRawMarkdown, cleanMarkdownContent, BOT_UA, DEFAULT_UA, FETCH_TIMEOUT } from '../../src/fetch';
import { cancelResponse, readResponseJson } from '../../src/utils/response';
import { escapeHtml } from '../../src/utils/dom';
import type { ReadResult, ReadSuccess } from '../../src/api/contracts';
import type { ApiIssue as PublicApiIssue } from '../../src/api/errors';
import type { ValidatedDocumentProfile } from '../../src/profile/validation/validated-profile';

/**
 * RFC-6201 Story D (batch 2): the worker conversion layer speaks the
 * canonical public API (`read` + `exportDocument`) only. The legacy
 * `Defuddle` facade, `DefuddleResponse`, `contentHtml`, `wordCount` and
 * `extractorType` are gone; every worker output below is a serializable
 * canonical contract.
 */

/** A successful worker conversion: canonical profile plus export output. */
export interface ConversionSuccess {
	readonly status: 'success';
	/** Canonical validated Document Profile (null only for raw-markdown output without a readable profile). */
	readonly profile: ValidatedDocumentProfile | null;
	readonly diagnostics: readonly PublicApiIssue[];
	/** The exported body: exporter output, or verified raw markdown. */
	readonly output: string;
	/** True when the exporter reported a recoverable degradation. */
	readonly lossy: boolean;
	/** True when `output` came from raw markdown embedded in the page, not an exporter. */
	readonly rawMarkdown: boolean;
}

/** A failed worker conversion: structured error, no output. */
export interface ConversionFailure {
	readonly status: 'failure';
	readonly error: { readonly code: string; readonly message: string };
	readonly issues: readonly PublicApiIssue[];
}

export type ConversionResult = ConversionSuccess | ConversionFailure;

function conversionFromReadFailure(result: Extract<ReadResult, { status: 'failure' }>): ConversionFailure {
	return {
		status: 'failure',
		error: { code: result.error.code, message: result.error.message },
		issues: result.issues,
	};
}

function conversionFromExportFailure(issues: readonly PublicApiIssue[]): ConversionFailure {
	return {
		status: 'failure',
		error: { code: 'EXPORT_FAILED', message: 'export failed' },
		issues,
	};
}

/** Read HTML through the canonical public `read` with the linkedom port injected. */
function readHtml(html: string, targetUrl: string, _language?: string): Promise<ReadResult> {
	void _language; // canonical `read` has no language option yet; the fetch layer still honors it
	return read(html, {
		url: targetUrl,
		diagnostics: true,
		parseHtml: (input, url) => parseLinkedomHTML(input, url),
	});
}

/** Export a successful read into the requested built-in format. */
function exportRead(
	result: ReadSuccess,
	format: 'html' | 'commonmark' | 'gfm',
	targetUrl: string,
): ConversionResult {
	const outcome = exportDocument(result.profile, {
		format,
		options: format === 'html' ? undefined : { common: { baseUrl: targetUrl } },
	});
	if (outcome.status === 'failure') {
		return conversionFromExportFailure(outcome.issues);
	}
	return {
		status: 'success',
		profile: result.profile,
		diagnostics: result.diagnostics,
		output: outcome.output,
		lossy: outcome.status === 'lossy',
		rawMarkdown: false,
	};
}

/**
 * RFC-6101 Story C: the markdown target is the hard-fork `gfm` exporter
 * routed through the validated-Profile boundary. Pure helper used by the
 * static marketing pages.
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

function hasOutput(output: string): boolean {
	return output.trim() !== '';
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
async function fetchRedditRead(targetUrl: string, language?: string): Promise<ReadResult> {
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
				await cancelResponse(response);
				if (location && response.status >= 300 && response.status < 400) {
					const next = new URL(location, url);
					if (next.protocol !== 'https:' || next.username || next.password ||
						!(next.hostname === 'reddit.com' || next.hostname.endsWith('.reddit.com'))) break;
					url = next.href;
				} else {
					break;
				}
			}
			if (url !== targetUrl) resolvedUrl = url;
		} catch {
			// Resolution failed — try with original URL
		}
	}

	return readHtml(redditSourceHtml(), resolvedUrl, language);
}

function redditSourceHtml(): string {
	return '<!DOCTYPE html><html><head><title>Reddit</title></head><body></body></html>';
}

/**
 * Fetch YouTube content without loading the watch page.
 * Uses oEmbed for metadata and the existing YoutubeExtractor (InnerTube API) for transcripts.
 * This avoids 429 rate-limiting that Cloudflare IPs receive from youtube.com.
 */
async function fetchYouTubeRead(targetUrl: string, language?: string): Promise<ReadResult> {
	const videoId = getYouTubeVideoId(targetUrl);
	if (!videoId) throw new Error('Could not extract YouTube video ID');

	let title = '';
	let author = '';
	let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

	try {
		const oEmbedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;
		const resp = await fetch(oEmbedUrl, { signal: AbortSignal.timeout(4000) });
		if (resp.ok) {
			const data = await readResponseJson(resp);
			title = getStringValue(data, 'title') || '';
			author = getStringValue(data, 'author_name') || '';
			thumbnailUrl = getStringValue(data, 'thumbnail_url') || thumbnailUrl;
		} else {
			await cancelResponse(resp);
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
	}).replace(/</g, '\\u003c');
	const pageTitle = title ? `${title} - YouTube` : 'YouTube';
	const minimalHtml = `<!DOCTYPE html><html><head><title>${escapeHtml(pageTitle)}</title><script type="application/ld+json">${schemaOrg}<\/script></head><body></body></html>`;

	return readHtml(minimalHtml, targetUrl, language);
}

function getStringValue(value: unknown, key: string): string | null {
	if (typeof value !== 'object' || value === null || !(key in value)) return null;
	const raw = (value as Record<string, unknown>)[key];
	return typeof raw === 'string' ? raw : null;
}


/**
 * /api/parse: return the serializable canonical read result
 * ({profile, diagnostics}) — never a synthesized legacy response.
 */
export async function parseHtml(html: string, url: string): Promise<ReadResult> {
	try {
		return await readHtml(html, url);
	} catch {
		return {
			status: 'failure',
			error: {
				code: 'READ_FAILED',
				message: 'the document could not be read',
				issues: [{ code: 'read-failed', path: '/input', message: 'the document could not be read' }],
			},
			issues: [],
		};
	}
}

export async function convertToHtml(targetUrl: string, language?: string): Promise<ConversionResult> {
	if (isYouTubeUrl(targetUrl)) {
		const result = await fetchYouTubeRead(targetUrl, language);
		return result.status === 'failure' ? conversionFromReadFailure(result) : exportRead(result, 'html', targetUrl);
	}
	if (isRedditUrl(targetUrl)) {
		const result = await fetchRedditRead(targetUrl, language);
		return result.status === 'failure' ? conversionFromReadFailure(result) : exportRead(result, 'html', targetUrl);
	}

	const initialUA = getInitialUA(targetUrl);
	const html = await fetchPage(targetUrl, initialUA, language);
	let result = await readHtml(html, targetUrl, language);
	let conversion = result.status === 'failure' ? conversionFromReadFailure(result) : exportRead(result, 'html', targetUrl);

	if (conversion.status === 'success' && !hasOutput(conversion.output) && initialUA !== BOT_UA) {
		try {
			const botHtml = await fetchPage(targetUrl, BOT_UA, language);
			const botResult = await readHtml(botHtml, targetUrl, language);
			if (botResult.status === 'success') {
				const botConversion = exportRead(botResult, 'html', targetUrl);
				if (botConversion.status === 'success' && hasOutput(botConversion.output)) {
					return botConversion;
				}
			}
		} catch {
			// Bot UA may be blocked — fall through to original result
		}
	}

	return conversion;
}


export async function convertToMarkdown(targetUrl: string, language?: string): Promise<ConversionResult> {
	// YouTube: bypass page fetch — use oEmbed + InnerTube API to avoid 429 rate-limiting
	if (isYouTubeUrl(targetUrl)) {
		const result = await fetchYouTubeRead(targetUrl, language);
		return result.status === 'failure' ? conversionFromReadFailure(result) : exportRead(result, 'gfm', targetUrl);
	}
	if (isRedditUrl(targetUrl)) {
		const result = await fetchRedditRead(targetUrl, language);
		return result.status === 'failure' ? conversionFromReadFailure(result) : exportRead(result, 'gfm', targetUrl);
	}

	const initialUA = getInitialUA(targetUrl);
	const html = await fetchPage(targetUrl, initialUA, language);
	const result = await readHtml(html, targetUrl, language);
	const conversion = result.status === 'failure'
		? conversionFromReadFailure(result)
		: exportRead(result, 'gfm', targetUrl);

	// If no content was exported, the page may be JS-rendered.
	// Retry with a bot UA — some sites serve pre-rendered content to bots.
	if (conversion.status === 'success' && !hasOutput(conversion.output) && initialUA !== BOT_UA) {
		try {
			const botHtml = await fetchPage(targetUrl, BOT_UA, language);

			// Check for raw markdown in the HTML before DOM parsing destroys
			// whitespace (e.g. tab-indented lists). Some sites like Obsidian
			// Publish embed raw markdown in a text node for bot UAs.
			const rawMarkdown = extractRawMarkdown(botHtml);
			if (rawMarkdown) {
				const raw = cleanMarkdownContent(rawMarkdown);
				const botResult = await readHtml(botHtml, targetUrl, language);
				// Raw markdown is an explicit worker output — never a fake
				// exporter result.
				return {
					status: 'success',
					profile: botResult.status === 'success' ? botResult.profile : null,
					diagnostics: botResult.status === 'success' ? botResult.diagnostics : [],
					output: raw,
					lossy: false,
					rawMarkdown: true,
				};
			}
			const botResult = await readHtml(botHtml, targetUrl, language);
			if (botResult.status === 'success') {
				const botConversion = exportRead(botResult, 'gfm', targetUrl);
				if (botConversion.status === 'success' && hasOutput(botConversion.output)) {
					return botConversion;
				}
			}
		} catch {
			// Bot UA may be blocked — fall through to original result
		}
	}

	return conversion;
}

/**
 * Build the markdown response body: canonical frontmatter (from the
 * profile's metadata claims) followed by the markdown export output.
 * Accepts only canonical conversion successes — no legacy fields are
 * read or produced.
 */
export function formatResponse(result: ConversionSuccess, sourceUrl: string): string {
	const frontmatter = result.profile
		? buildFrontmatter(result.profile, sourceUrl)
		: buildFrontmatter({ metadata: { claims: [] } }, sourceUrl);
	return frontmatter + result.output;
}
