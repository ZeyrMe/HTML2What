import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — synchronous concrete extractor batch
 * (linkedin / bluesky / threads).
 *
 * These three concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * deleted legacy `BaseExtractor` base or the legacy `ExtractorOptions`
 * alias; those legacy contracts no longer exist anywhere in production.
 */

const MIGRATED_MODULES = [
	'src/extractors/linkedin.ts',
	'src/extractors/bluesky.ts',
	'src/extractors/threads.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

function loadModule(relative: string): Promise<SourceExtractorConstructor> {
	return import(/* @vite-ignore */ `../../${relative}`).then((module) => {
		const Constructor = Object.values(module)[0] as SourceExtractorConstructor;
		expect(typeof Constructor).toBe('function');
		return Constructor;
	});
}

describe('RFC-6201 social sync concrete extractor source contract (batch: linkedin/bluesky/threads)', () => {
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

	test('linkedin post, metadata, comment extraction and includeReplies gating', async () => {
		const { LinkedInExtractor } = await import('../../src/extractors/linkedin');
		const Constructor: SourceExtractorConstructor = LinkedInExtractor;
		expect(new Constructor(emptyDocument(), 'https://www.linkedin.com/feed/').canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><body>
				<article role="article" class="feed-shared-update-v2" data-urn="urn:li:activity:123">
					<span class="update-components-actor__title">Alice</span>
					<div class="update-components-text update-components-update-v2__commentary">Hello LinkedIn post</div>
					<article class="comments-comment-entity">
						<a class="comments-comment-meta__description-container" href="/in/bob">
							<span class="comments-comment-meta__description-title">Bob</span>
						</a>
						<div class="comments-comment-entity__content">
							<div class="update-components-text">Nice post</div>
						</div>
					</article>
				</article>
			</body></html>`,
		);

		const instance = new Constructor(doc, 'https://www.linkedin.com/posts/alice-123');
		expect(instance.canExtract()).toBe(true);

		const output = instance.extract();
		expect(output.contentHtml).toContain('linkedin post');
		expect(output.contentHtml).toContain('linkedin comments');
		expect(output.contentHtml).toContain('Bob');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect(output.variables?.title).toBe('Post by Alice on LinkedIn');
		expect(output.variables?.author).toBe('Alice');
		expect(output.variables?.site).toBe('LinkedIn');

		const noReplies = new Constructor(doc, 'https://www.linkedin.com/posts/alice-123', undefined, {
			includeReplies: false,
		}).extract();
		expect(noReplies.contentHtml).toContain('linkedin post');
		expect(noReplies.contentHtml).not.toContain('comments');
		expect(noReplies.contentHtml).not.toContain('Bob');
	});

	test('bluesky thread, reply extraction and includeReplies gating', async () => {
		const { BlueskyExtractor } = await import('../../src/extractors/bluesky');
		const Constructor: SourceExtractorConstructor = BlueskyExtractor;
		expect(new Constructor(emptyDocument(), 'https://bsky.app/profile/alice.test').canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><body>
				<div data-testid="postThreadScreen">
					<div data-testid="postThreadItem-by-alice.test">
						<a aria-label="Alice's avatar" href="/profile/alice.test"></a>
						<div data-word-wrap="1">Hello Bluesky</div>
					</div>
					<div data-testid="postThreadItem-by-bob.test">
						<a href="/profile/bob.test">Bob</a>
						<div data-word-wrap="1">A reply</div>
					</div>
				</div>
			</body></html>`,
		);

		const instance = new Constructor(doc, 'https://bsky.app/profile/alice.test/post/1');
		expect(instance.canExtract()).toBe(true);

		const output = instance.extract();
		expect(output.contentHtml).toContain('Hello Bluesky');
		expect(output.contentHtml).toContain('bluesky comments');
		expect(output.contentHtml).toContain('A reply');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect(output.variables?.title).toBe('Post by Alice on Bluesky');
		expect(output.variables?.author).toBe('Alice');
		expect(output.variables?.site).toBe('Bluesky');

		const noReplies = new Constructor(doc, 'https://bsky.app/profile/alice.test/post/1', undefined, {
			includeReplies: false,
		}).extract();
		expect(noReplies.contentHtml).toContain('Hello Bluesky');
		expect(noReplies.contentHtml).not.toContain('comments');
		expect(noReplies.contentHtml).not.toContain('A reply');
	});

	test('threads post, metadata, reply extraction and includeReplies gating', async () => {
		const { ThreadsExtractor } = await import('../../src/extractors/threads');
		const Constructor: SourceExtractorConstructor = ThreadsExtractor;
		expect(new Constructor(emptyDocument(), 'https://www.threads.com/@alice').canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><body>
				<div data-pagelet="threads_post_page_1">
					<div data-pressable-container>
						<a href="/@alice" role="link">alice</a>
						<span dir="auto">Hello Threads</span>
						<time datetime="2026-01-02T10:00:00Z"></time>
					</div>
				</div>
				<div data-pagelet="threads_post_page_2">
					<div data-pressable-container>
						<a href="/@bob" role="link">bob</a>
						<span dir="auto">A reply on Threads</span>
						<time datetime="2026-01-03T10:00:00Z"></time>
					</div>
				</div>
			</body></html>`,
		);

		const instance = new Constructor(doc, 'https://www.threads.com/@alice/post/1');
		expect(instance.canExtract()).toBe(true);

		const output = instance.extract();
		expect(output.contentHtml).toContain('Hello Threads');
		expect(output.contentHtml).toContain('threads comments');
		expect(output.contentHtml).toContain('A reply on Threads');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect(output.variables?.title).toBe('Post by @alice on Threads');
		expect(output.variables?.author).toBe('@alice');
		expect(output.variables?.site).toBe('Threads');
		expect(output.variables?.published).toBe('2026-01-02');

		const noReplies = new Constructor(doc, 'https://www.threads.com/@alice/post/1', undefined, {
			includeReplies: false,
		}).extract();
		expect(noReplies.contentHtml).toContain('Hello Threads');
		expect(noReplies.contentHtml).not.toContain('comments');
		expect(noReplies.contentHtml).not.toContain('A reply on Threads');
	});
});
