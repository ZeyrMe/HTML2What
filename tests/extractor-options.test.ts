import { describe, test, expect, vi } from 'vitest';
import { parseLinkedomHTML } from '../src/utils/linkedom-compat';
import { ExtractorRegistry } from '../src/extractor-registry';
import type { SourceExtractorOptions } from '../src/sources/contracts';
import { RedditExtractor } from '../src/extractors/reddit';
import { TwitterExtractor } from '../src/extractors/twitter';
import { HackerNewsExtractor } from '../src/extractors/hackernews';
import { GitHubExtractor } from '../src/extractors/github';

// Regression tests for #347: several extractors declared a narrower constructor
// than ExtractorRegistry calls, so `schemaOrgData` and `options` were dropped on
// the way to `super()` and `this.options` was permanently `{}`. The failure was
// silent — `includeReplies: false` was ignored and an injected `options.fetch`
// was never used.

// Structural view: migrated concrete extractors no longer extend the legacy
// base (RFC-6201 Story D incremental migration); they only need to expose the
// runner-facing context getters this regression asserts.
type ExtractorConstructor = new (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
) => { extractorOptions: Readonly<SourceExtractorOptions>; schemaData: unknown };

// Every extractor the registry can construct with four arguments. A narrower
// constructor here means the caller's options are silently discarded.
// x-article (substack) is intentionally absent: it is migrated to the
// direct SourceExtractor contract (RFC-6201 Story D) and neither reads
// options nor schema.org data, so there is nothing to forward.
const EXTRACTORS: [string, ExtractorConstructor][] = [
	['reddit', RedditExtractor],
	['twitter', TwitterExtractor],
	['hackernews', HackerNewsExtractor],
	['github', GitHubExtractor],
];

const CONVERSATION_EXTRACTORS = [
	['chatgpt', () => import('../src/extractors/chatgpt').then(module => module.ChatGPTExtractor)],
	['claude', () => import('../src/extractors/claude').then(module => module.ClaudeExtractor)],
	['gemini', () => import('../src/extractors/gemini').then(module => module.GeminiExtractor)],
	['grok', () => import('../src/extractors/grok').then(module => module.GrokExtractor)],
] as const;

// Prime the registry before dynamically importing conversation extractors. The
// conversation base uses the source runtime, which in turn loads the registry;
// priming this shared module avoids evaluating that legacy cycle twice.
void ExtractorRegistry;

const REDDIT_URL = 'https://www.reddit.com/r/PKMS/comments/1uqti0c/x/';

// Old-Reddit DOM shape, so prefersAsync() stays false and no fetch is attempted.
const OLD_REDDIT_HTML = `<!doctype html><html><body>
<div class="thing link" data-author="alice" data-subreddit="PKMS">
  <a class="title" href="/x">A post title</a>
  <div class="usertext-body"><div class="md"><p>The original post body.</p></div></div>
</div>
<div class="commentarea"><div class="sitetable">
  <div class="thing comment"><div class="entry">
    <div class="tagline"><span class="score unvoted">412 points</span><time datetime="2026-07-18T10:00:00Z">1d</time></div>
    <div class="usertext-body"><div class="md"><p>MARKER_COMMENT_TEXT</p></div></div>
  </div></div>
</div></div>
</body></html>`;

describe('extractor constructors forward schemaOrgData and options', () => {
	test.each(EXTRACTORS)('%s', (_name, Extractor) => {
		const document = parseLinkedomHTML('<html><body></body></html>');
		const schemaOrgData = { '@type': 'Article' };
		const options: SourceExtractorOptions = { includeReplies: false, language: 'fr' };

		const instance = new Extractor(document, 'https://example.com/', schemaOrgData, options);

		expect(instance.extractorOptions).toEqual(options);
		expect(instance.schemaData).toBe(schemaOrgData);
	});

	test.each(CONVERSATION_EXTRACTORS)('%s', async (_name, loadExtractor) => {
		const Extractor = await loadExtractor();
		const document = parseLinkedomHTML('<html><body></body></html>');
		const schemaOrgData = { '@type': 'Article' };
		const options: SourceExtractorOptions = { includeReplies: false, language: 'fr' };

		const instance = new Extractor(document, 'https://example.com/', schemaOrgData, options);

		expect(instance.extractorOptions).toEqual(options);
		expect(instance.schemaData).toBe(schemaOrgData);
	});
});

describe('includeReplies', () => {
	test('comments are included by default', async () => {
		const document = parseLinkedomHTML(OLD_REDDIT_HTML);
		const result = new RedditExtractor(document, REDDIT_URL).extract();

		expect(result.contentHtml).toContain('MARKER_COMMENT_TEXT');
	});

	test('includeReplies: false drops comments', async () => {
		const document = parseLinkedomHTML(OLD_REDDIT_HTML);
		const result = new RedditExtractor(document, REDDIT_URL, undefined, { includeReplies: false }).extract();

		expect(result.contentHtml).not.toContain('MARKER_COMMENT_TEXT');
	});
});

describe('options.fetch', () => {
	test('RedditExtractor routes its requests through an injected fetch', async () => {
		const document = parseLinkedomHTML('<html><body><shreddit-post></shreddit-post></body></html>');
		const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('', { status: 403 }));

		const extractor = new RedditExtractor(document, REDDIT_URL, undefined, { fetch });

		// Both sources refuse, so extraction fails — the assertion is that the
		// injected fetch was reached at all rather than globalThis.fetch.
		await expect(extractor.extractAsync()).rejects.toThrow('403');

		const requested = fetch.mock.calls.map(call => call[0] as string);
		expect(requested).toContain('https://old.reddit.com/r/PKMS/comments/1uqti0c/x/');
		expect(requested.some(url => url.endsWith('.rss'))).toBe(true);
	});
});
