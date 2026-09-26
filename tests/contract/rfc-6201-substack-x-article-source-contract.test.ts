import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';
import { SubstackExtractor } from '../../src/extractors/substack';
import { XArticleExtractor } from '../../src/extractors/x-article';

/**
 * RFC-6201 incremental migration — synchronous concrete extractor batch
 * (substack / x-article). Both are sync, fetch-free concrete extractors.
 *
 * These two concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * deleted legacy `BaseExtractor` base or the legacy `ExtractorOptions`
 * alias; those legacy contracts no longer exist anywhere in production.
 */

const MIGRATED_MODULES = [
	'src/extractors/substack.ts',
	'src/extractors/x-article.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

function makeSubstackPreloadHTML(): string {
	const post = {
		title: 'Preload Post Title',
		body_html: '<p>PRELOAD_BODY_MARKER</p>',
		post_date: '2026-01-02T03:04:05+00:00',
		publishedBylines: [{ name: 'Preload Author' }],
	};
	const payload = JSON.stringify({ feedData: { initialPost: { post } } });
	const escaped = payload.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
	return `<html><head>
		<meta property="og:title" content="OG Fallback Title">
		<meta property="og:description" content="OG fallback description">
	</head><body>
		<script>window._preloads = JSON.parse("${escaped}")</script>
	</body></html>`;
}

function makeSubstackNoteHTML(): string {
	return `<html><head>
		<meta property="og:title" content="Note Author (@noteauthor)">
		<meta property="og:description" content="A note description">
	</head><body>
		<div class="feedPermalinkUnit">
			<div class="feedCommentBody">
				<div class="ProseMirror FeedProseMirror"><p>NOTE_TEXT_MARKER</p></div>
			</div>
		</div>
	</body></html>`;
}

function makeXArticleHTML(): string {
	return `<html><head>
		<meta property="og:title" content="X Author on X:">
	</head><body>
		<div data-testid="twitterArticleReadView">
			<div data-testid="twitterArticleRichTextView">
				<h1 data-testid="twitter-article-title">X Article Headline</h1>
				<div itemprop="author">
					<meta itemprop="name" content="X Author">
					<meta itemprop="additionalName" content="xauthor">
				</div>
				<div data-testid="simpleTweet">
					<div data-testid="User-Name"><a>X Author</a> <a>@xauthor</a></div>
					<div data-testid="tweetText">EMBEDDED_TWEET_MARKER</div>
				</div>
				<div data-testid="markdown-code-block">
					<span>bash</span>
					<pre><code class="language-bash">CODE_BLOCK_MARKER</code></pre>
				</div>
			</div>
		</div>
	</body></html>`;
}

describe('RFC-6201 sync concrete extractor source contract (batch: substack/x-article)', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the two extractors are structurally source extractors with default async behavior', () => {
		const Constructors: SourceExtractorConstructor[] = [SubstackExtractor, XArticleExtractor];
		for (const Constructor of Constructors) {
			const instance: SourceExtractor = new Constructor(
				emptyDocument(),
				'https://example.com/page',
				undefined,
				{},
			);
			expect(instance.canExtract()).toBe(false);
			expect(instance.canExtractAsync()).toBe(false);
			expect(instance.prefersAsync()).toBe(false);
			expect(instance.constructor.name).toBe(Constructor.name);
		}
	});

	test('substack preload fallback injects body_html and extracts post metadata', () => {
		const document = parseLinkedomHTML(makeSubstackPreloadHTML());
		const extractor = new SubstackExtractor(document, 'https://substack.com/p/preload-post');

		expect(extractor.canExtract()).toBe(true);

		// The SSR preload body_html is injected into the working document so
		// the pipeline can process it under the injected selector.
		const injected = document.querySelector('[data-defuddle-substack-post]');
		expect(injected).not.toBeNull();
		expect(injected!.innerHTML).toContain('PRELOAD_BODY_MARKER');

		const output = extractor.extract();
		expect(output.contentSelector).toBe('[data-defuddle-substack-post]');
		expect(output.variables?.['title']).toBe('Preload Post Title');
		expect(output.variables?.['author']).toBe('Preload Author');
		expect(output.variables?.['site']).toBe('Substack');
		expect(output.variables?.['published']).toBe('2026-01-02T03:04:05+00:00');

		// Re-running the constructor must not double-inject the wrapper.
		new SubstackExtractor(document, 'https://substack.com/p/preload-post');
		expect(document.querySelectorAll('[data-defuddle-substack-post]').length).toBe(1);
	});

	test('substack note permalink extracts the note body and author from og:title', () => {
		const document = parseLinkedomHTML(makeSubstackNoteHTML());
		const extractor = new SubstackExtractor(document, 'https://substack.com/@noteauthor/note/c-abc123');

		expect(extractor.canExtract()).toBe(true);

		const output = extractor.extract();
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect(output.contentHtml).toContain('NOTE_TEXT_MARKER');
		expect(output.variables?.['title']).toBe('Note Author (@noteauthor)');
		expect(output.variables?.['author']).toBe('Note Author');
		expect(output.variables?.['site']).toBe('Substack');
	});

	test('x-article extracts headline, author, embedded tweet and code block', async () => {
		const document = parseLinkedomHTML(makeXArticleHTML());
		const url = 'https://x.com/xauthor/article/123456789';
		const extractor = new XArticleExtractor(document, url);

		expect(extractor.canExtract()).toBe(true);
		expect(extractor.canExtractAsync()).toBe(false);
		expect(extractor.prefersAsync()).toBe(false);

		const output = extractor.extract();
		expect(output.variables?.['title']).toBe('X Article Headline');
		expect(output.variables?.['author']).toBe('X Author (@xauthor)');
		expect(output.variables?.['site']).toBe('X (Twitter)');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);

		// Embedded tweet converts to a clean blockquote with cite + text.
		expect(output.contentHtml).toContain('embedded-tweet');
		expect(output.contentHtml).toContain('EMBEDDED_TWEET_MARKER');
		expect(output.contentHtml).toContain('X Author @xauthor');

		// Code block converts to a clean pre/code with language metadata.
		expect(output.contentHtml).toContain('CODE_BLOCK_MARKER');
		expect(output.contentHtml).toMatch(/<code[^>]*data-lang="bash"/);

		// Default async behavior delegates to the sync path.
		const asyncOutput = await extractor.extractAsync();
		expect(asyncOutput.contentHtml).toBe(output.contentHtml);
	});
});
