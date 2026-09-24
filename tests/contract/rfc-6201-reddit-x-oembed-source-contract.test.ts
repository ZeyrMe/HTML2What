import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — Reddit / XOembed concrete extractor batch
 * (network-preferring extractors).
 *
 * These two concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * legacy `BaseExtractor` base (`src/extractors/_base.ts`) or the legacy
 * `ExtractorOptions` alias. The base stays in place only for the remaining
 * not-yet-migrated concrete extractors.
 */

const MIGRATED_MODULES = [
	'src/extractors/reddit.ts',
	'src/extractors/x-oembed.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

// Old-Reddit DOM shape; keeps prefersAsync() false so no fetch is attempted.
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

describe('RFC-6201 reddit / x-oembed concrete extractor source contract', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the two extractors are structurally source extractors with fail-closed empty-document probes', async () => {
		const { RedditExtractor } = await import('../../src/extractors/reddit');
		const { XOembedExtractor } = await import('../../src/extractors/x-oembed');

		const reddit: SourceExtractor = new (
			RedditExtractor as SourceExtractorConstructor
		)(emptyDocument(), 'https://www.reddit.com/r/PKMS/comments/1uqti0c/x/', undefined, {
			// Fail closed without touching the real network: the async path
			// must reject rather than fabricate content.
			fetch: (async () => { throw new Error('offline'); }) as typeof globalThis.fetch,
		});
		expect(reddit.canExtract()).toBe(false);
		// Comments page without old-Reddit markup: the async network path is
		// the only viable source. Linkedom has no browser layout, so
		// prefersAsync() is true (server-side fetch of the feed/old.reddit).
		expect(reddit.canExtractAsync()).toBe(true);
		expect(reddit.prefersAsync()).toBe(true);
		expect(reddit.constructor.name).toBe('RedditExtractor');

		const xoembed: SourceExtractor = new (
			XOembedExtractor as SourceExtractorConstructor
		)(emptyDocument(), 'https://x.com/alice/status/1', undefined, {});
		expect(xoembed.canExtract()).toBe(false);
		expect(xoembed.canExtractAsync()).toBe(true);
		expect(xoembed.prefersAsync()).toBe(true);
		expect(xoembed.constructor.name).toBe('XOembedExtractor');

		// Fail-closed default async behavior: the sync path of XOembed is a
		// total, empty refusal (never fabricated content), and extractAsync()
		// on a status URL without network access rejects rather than silently
		// returning nothing.
		expect(xoembed.extract()).toEqual({ content: '', contentHtml: '' });
		await expect(
			new (XOembedExtractor as SourceExtractorConstructor)(emptyDocument(), 'https://x.com/alice/status/9', undefined, {
				fetch: (async () => { throw new Error('offline'); }) as typeof globalThis.fetch,
			}).extractAsync(),
		).rejects.toBeInstanceOf(Error);
		await expect(reddit.extractAsync()).rejects.toBeInstanceOf(Error);
	});

	test('reddit old-Reddit sync extraction keeps post, comment, and variable output', async () => {
		const { RedditExtractor } = await import('../../src/extractors/reddit');
		const Constructor: SourceExtractorConstructor = RedditExtractor;
		const document = parseLinkedomHTML(OLD_REDDIT_HTML);
		const url = 'https://www.reddit.com/r/PKMS/comments/1uqti0c/x/';

		const instance: SourceExtractor = new Constructor(document, url, undefined, {});
		expect(instance.canExtract()).toBe(true);
		// Old-Reddit markup present: the DOM is authoritative, no network.
		expect(instance.canExtractAsync()).toBe(false);
		expect(instance.prefersAsync()).toBe(false);

		const output = instance.extract();
		expect(output.contentHtml).toContain('The original post body.');
		expect(output.contentHtml).toContain('MARKER_COMMENT_TEXT');
		expect(output.extractedContent?.subreddit).toBe('PKMS');
		expect(output.extractedContent?.postAuthor).toBe('alice');
		expect(output.variables?.title).toBe('A post title');
		expect(output.variables?.author).toBe('alice');
		expect(output.variables?.site).toBe('r/PKMS');
		expect(typeof output.variables?.description).toBe('string');

		// includeReplies gating is still honored by the direct-contract path.
		const noReplies = new Constructor(
			parseLinkedomHTML(OLD_REDDIT_HTML),
			url,
			undefined,
			{ includeReplies: false },
		).extract();
		expect(noReplies.contentHtml).toContain('The original post body.');
		expect(noReplies.contentHtml).not.toContain('MARKER_COMMENT_TEXT');

		// The async path is network-driven even when the DOM already carries
		// old-Reddit markup: with an offline fetch port it must fail closed
		// (reject) rather than fabricate or silently re-serve the sync output.
		const offline = new Constructor(
			parseLinkedomHTML(OLD_REDDIT_HTML),
			url,
			undefined,
			{ fetch: (async () => { throw new Error('offline'); }) as typeof globalThis.fetch },
		);
		await expect(offline.extractAsync()).rejects.toBeInstanceOf(Error);

		// Sync and async equivalence on representative old-Reddit output: when
		// the injected fetch port serves the same old-Reddit markup, the async
		// path produces exactly the sync extraction result.
		const served = new Constructor(
			parseLinkedomHTML(OLD_REDDIT_HTML),
			url,
			undefined,
			{
				fetch: (async () => new Response(OLD_REDDIT_HTML, {
					status: 200,
					headers: { 'Content-Type': 'text/html' },
				})) as typeof globalThis.fetch,
			},
		);
		await expect(served.extractAsync()).resolves.toEqual(output);
	});

	test('x-oembed async extraction uses the injected fetch port (FxTwitter first, oEmbed fallback)', async () => {
		const { XOembedExtractor } = await import('../../src/extractors/x-oembed');
		const Constructor: SourceExtractorConstructor = XOembedExtractor;
		const document = emptyDocument();

		const urls: string[] = [];
		const fetch = (async (input: RequestInfo | URL) => {
			urls.push(String(input));
			if (String(input).startsWith('https://api.fxtwitter.com/')) {
				return new Response(JSON.stringify({
					code: 200,
					tweet: {
						text: 'Hello from FxTwitter',
						author: { name: 'Alice', screen_name: 'alice' },
					},
				}), { status: 200 });
			}
			// oEmbed fallback (FxTwitter miss on a different URL shape).
			return new Response(JSON.stringify({
				html: '<blockquote><p>Hello from oEmbed</p><a>Jan 1, 2024</a></blockquote>',
				author_name: 'Alice',
				author_url: 'https://twitter.com/alice',
				provider_name: 'Twitter',
			}), { status: 200 });
		}) as typeof globalThis.fetch;

		const instance = new Constructor(document, 'https://x.com/alice/status/123', undefined, { fetch });
		expect(instance.canExtractAsync()).toBe(true);
		expect(instance.prefersAsync()).toBe(true);

		const output = await instance.extractAsync();
		expect(output.contentHtml).toContain('Hello from FxTwitter');
		expect(output.variables?.title).toBe('Post by @alice on X');
		expect(output.variables?.author).toBe('@alice');
		expect(output.variables?.site).toBe('X (Twitter)');
		// Caller-injected fetch is used, and the preferred source is tried first.
		expect(urls.length).toBeGreaterThan(0);
		expect(urls[0]).toContain('api.fxtwitter.com/alice/status/123');

		// FxTwitter failure falls back to the oEmbed endpoint through the same port.
		const fallback = new Constructor(document, 'https://x.com/alice/status/456', undefined, {
			fetch: (async () => new Response(JSON.stringify({
				html: '<blockquote><p>Hello from oEmbed</p></blockquote>',
				author_name: 'Alice',
				author_url: 'https://twitter.com/alice',
				provider_name: 'Twitter',
			}), { status: 200 })) as typeof globalThis.fetch,
		});
		const oembedOutput = await fallback.extractAsync();
		expect(oembedOutput.contentHtml).toContain('Hello from oEmbed');
	});

	test('reddit async extraction prefers old.reddit through the injected fetch port', async () => {
		const { RedditExtractor } = await import('../../src/extractors/reddit');
		const Constructor: SourceExtractorConstructor = RedditExtractor;
		const document = parseLinkedomHTML('<html><body></body></html>');
		const url = 'https://www.reddit.com/r/PKMS/comments/1uqti0c/x/';

		const urls: string[] = [];
		const oldRedditFetch = (async (input: RequestInfo | URL) => {
			urls.push(String(input));
			return new Response(OLD_REDDIT_HTML, {
				status: 200,
				headers: { 'Content-Type': 'text/html' },
			});
		}) as typeof globalThis.fetch;

		const instance = new Constructor(document, url, undefined, { fetch: oldRedditFetch });
		const output = await instance.extractAsync();
		expect(urls).toEqual(['https://old.reddit.com/r/PKMS/comments/1uqti0c/x/']);
		expect(output.contentHtml).toContain('The original post body.');
		expect(output.contentHtml).toContain('MARKER_COMMENT_TEXT');
		expect(output.variables?.title).toBe('A post title');
	});
});
