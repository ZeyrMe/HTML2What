import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — synchronous concrete extractor batch
 * (discourse / github / lwn).
 *
 * These three concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * legacy `BaseExtractor` base (`src/extractors/_base.ts`) or the legacy
 * `ExtractorOptions` alias. The base stays in place only for the remaining
 * not-yet-migrated concrete extractors.
 */

const MIGRATED_MODULES = [
	'src/extractors/discourse.ts',
	'src/extractors/github.ts',
	'src/extractors/lwn.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

function loadModule(relative: string): Promise<SourceExtractorConstructor> {
	return import(`../../${relative}`).then((module) => {
		const Constructor = Object.values(module)[0] as SourceExtractorConstructor;
		expect(typeof Constructor).toBe('function');
		return Constructor;
	});
}

describe('RFC-6201 sync concrete extractor source contract (batch: discourse/github/lwn)', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the three extractors are structurally source extractors with default async behavior', async () => {
		for (const relative of MIGRATED_MODULES) {
			const Constructor = await loadModule(relative);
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
			const asyncOutput = await instance.extractAsync();
			expect(typeof asyncOutput.contentHtml).toBe('string');
		}
	});

	test('discourse probe, post/comment extraction and permalink resolution', async () => {
		const { DiscourseExtractor } = await import('../../src/extractors/discourse');
		const Constructor: SourceExtractorConstructor = DiscourseExtractor;
		const miss = new Constructor(emptyDocument(), 'https://forum.example/t/topic/1');
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><head>
				<meta name="generator" content="Discourse 3.1">
				<meta property="og:site_name" content="Example Forum">
			</head><body>
				<h1 data-topic-id="42">Hello <span class="topic-statuses">x</span></h1>
				<span class="badge-category__name">general</span>
				<a class="discourse-tag" data-tag-name="intro">intro</a>
				<div class="topic-post topic-owner">
					<div class="names"><a data-user-card="alice">Alice</a></div>
					<span class="relative-date" data-time="1700000000000"></span>
					<a class="post-date" href="/t/topic/42/1">link</a>
					<div class="cooked"><p>First post</p></div>
				</div>
				<div class="topic-post">
					<div class="names"><a data-user-card="bob">Bob</a></div>
					<a class="post-date" href="/t/topic/42/2">link</a>
					<div class="cooked"><p>A reply</p></div>
				</div>
			</body></html>`,
		);
		const instance = new Constructor(doc, 'https://forum.example/t/topic/42');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentHtml).toContain('First post');
		expect(output.contentHtml).toContain('A reply');
		expect(output.contentHtml).toContain('https://forum.example/t/topic/42/2');
		expect(output.extractedContent).toMatchObject({ topicId: '42', category: 'general', tags: 'intro' });
		expect(output.variables).toMatchObject({ title: 'Hello', author: 'alice', site: 'Example Forum' });
		// includeReplies: false suppresses comments
		const noReplies = new Constructor(parseLinkedomHTML(doc.documentElement.outerHTML), 'https://forum.example/t/topic/42', undefined, { includeReplies: false });
		const noRepliesOutput = noReplies.extract();
		expect(noRepliesOutput.contentHtml).toContain('First post');
		expect(noRepliesOutput.contentHtml).not.toContain('A reply');
		// extractAsync delegates to extract
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);
	});

	test('github probe, issue extraction and code-block normalization', async () => {
		const { GitHubExtractor } = await import('../../src/extractors/github');
		const Constructor: SourceExtractorConstructor = GitHubExtractor;
		const miss = new Constructor(
			parseLinkedomHTML('<html><head><meta name="octolytics-url" content="https://github.com"></head><body></body></html>'),
			'https://github.com/example/repo/issues/1',
		);
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><head><meta name="octolytics-url" content="https://github.com"></head><body>
				<div data-testid="issue-metadata-sticky"></div>
				<div data-testid="issue-viewer-issue-container">
					<a data-testid="issue-body-header-author" href="/users/alice">alice</a>
					<relative-time datetime="2023-11-14T22:13:20Z"></relative-time>
					<div data-testid="issue-body-viewer"><div class="markdown-body">
						<p>Issue body</p>
						<div class="highlight highlight-source-ts" data-snippet-clipboard-copy-content="const x = 1;"><pre>…</pre></div>
					</div></div>
				</div>
			</body></html>`,
		);
		const instance = new Constructor(doc, 'https://github.com/example/repo/issues/7');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentHtml).toContain('Issue body');
		expect(output.contentHtml).toContain('<pre><code data-lang="ts" class="language-ts">const x = 1;</code></pre>');
		expect(output.extractedContent).toMatchObject({ type: 'issue', number: '7', owner: 'example', repository: 'repo' });
		expect(output.variables).toMatchObject({
			author: 'users/alice',
			published: '2023-11-14T22:13:20Z',
			site: 'GitHub - example/repo',
		});
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);
	});

	test('lwn probe, article extraction and comment tree', async () => {
		const { LwnExtractor } = await import('../../src/extractors/lwn');
		const Constructor: SourceExtractorConstructor = LwnExtractor;
		const miss = new Constructor(emptyDocument(), 'https://lwn.net/Articles/1/');
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><head><meta property="og:description" content="An article"></head><body>
				<div class="PageHeadline"><h1>Some headline</h1></div>
				<div class="Byline">By carol. Posted November 14, 2023</div>
				<div class="ArticleText"><main>
					<p>Article body</p>
					<hr>
					<details class="CommentBox" open><summary><span class="CommentPoster"><b>carol</b> Posted November 14, 2023 <a href="/Articles/2">link</a></span></summary>
						<div class="FormattedComment"><p>Comment body</p></div>
					</details>
				</main></div>
			</body></html>`,
		);
		const instance = new Constructor(doc, 'https://lwn.net/Articles/1/');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentHtml).toContain('Article body');
		expect(output.contentHtml).toContain('Comment body');
		expect(output.contentHtml).toContain('https://lwn.net/Articles/2');
		expect(output.variables).toMatchObject({
			title: 'Some headline',
			author: 'carol',
			site: 'LWN.net',
			published: '2023-11-14',
			description: 'An article',
		});
		// includeReplies: false suppresses comments
		const noReplies = new Constructor(parseLinkedomHTML(doc.documentElement.outerHTML), 'https://lwn.net/Articles/1/', undefined, { includeReplies: false });
		const noRepliesOutput = noReplies.extract();
		expect(noRepliesOutput.contentHtml).toContain('Article body');
		expect(noRepliesOutput.contentHtml).not.toContain('Comment body');
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);
	});
});
