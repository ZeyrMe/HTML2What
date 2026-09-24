import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — synchronous concrete extractor batch
 * (mastodon / nytimes).
 *
 * These two concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * legacy `BaseExtractor` base (`src/extractors/_base.ts`) or the legacy
 * `ExtractorOptions` alias. The base stays in place only for the remaining
 * not-yet-migrated concrete extractors.
 */

const MIGRATED_MODULES = [
	'src/extractors/mastodon.ts',
	'src/extractors/nytimes.ts',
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

describe('RFC-6201 sync concrete extractor source contract (batch: mastodon/nytimes)', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the two extractors are structurally source extractors with default async behavior', async () => {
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
		}
		// Both extractors stay fail-closed on an unmatchable page: the async
		// path delegates the sync failure instead of masking it.
		const NytimesConstructor = await loadModule('src/extractors/nytimes.ts');
		const nyt = new NytimesConstructor(emptyDocument(), 'https://example.com/page', undefined, {});
		await expect(nyt.extractAsync()).rejects.toThrow('missing preloaded article data');
		const MastodonConstructor = await loadModule('src/extractors/mastodon.ts');
		const mastodon = new MastodonConstructor(emptyDocument(), 'https://example.com/page', undefined, {});
		await expect(mastodon.extractAsync()).rejects.toThrow('missing the main post');
		expect(() => mastodon.extract()).toThrow('missing the main post');
	});

	test('mastodon probe, thread/reply extraction, includeReplies and permalink resolution', async () => {
		const { MastodonExtractor } = await import('../../src/extractors/mastodon');
		const Constructor: SourceExtractorConstructor = MastodonExtractor;
		const miss = new Constructor(emptyDocument(), 'https://mastodon.social/@user/12345678');
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><head><meta property="og:site_name" content="Mastodon"></head><body id="mastodon">
				<div class="detailed-status__wrapper">
					<div class="status" data-id="1">
						<span class="display-name__html">Alice</span>
						<span class="display-name__account">@alice@example.com</span>
						<div class="status__content"><div class="status__content__text">Main <span class="invisible">https://</span>post</div></div>
						<a class="status__relative-time" href="/@alice/1"><time datetime="2024-01-02T03:04:05Z"></time></a>
					</div>
				</div>
				<div class="status__wrapper">
					<div class="status" data-id="2">
						<span class="display-name__html">Bob</span>
						<span class="display-name__account">@bob@example.com</span>
						<div class="status__content"><div class="status__content__text">A reply</div></div>
						<a class="status__relative-time" href="/@bob/2"><time datetime="2024-01-02T05:06:07Z"></time></a>
					</div>
				</div>
			</body></html>`,
		);
		const instance = new Constructor(doc, 'https://mastodon.social/@alice/1');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentHtml).toContain('Main');
		expect(output.contentHtml).toContain('post');
		expect(output.contentHtml).toContain('A reply');
		expect(output.contentHtml).toContain('https://mastodon.social/@bob/2');
		expect(output.extractedContent).toMatchObject({ postAuthor: 'alice@example.com' });
		expect(output.variables).toMatchObject({
			author: 'Alice',
			title: 'Post by Alice on Mastodon',
		});
		// includeReplies: false suppresses replies
		const noReplies = new Constructor(
			parseLinkedomHTML(doc.documentElement.outerHTML),
			'https://mastodon.social/@alice/1',
			undefined,
			{ includeReplies: false },
		);
		const noRepliesOutput = noReplies.extract();
		expect(noRepliesOutput.contentHtml).toContain('Main');
		expect(noRepliesOutput.contentHtml).not.toContain('A reply');
		// extractAsync delegates to extract
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);
	});

	test('nytimes probe, preloaded-JSON rendering and contentSelector', async () => {
		const { NytimesExtractor } = await import('../../src/extractors/nytimes');
		const Constructor: SourceExtractorConstructor = NytimesExtractor;
		const miss = new Constructor(emptyDocument(), 'https://www.nytimes.com/2024/01/02/us/politics/article.html');
		expect(miss.canExtract()).toBe(false);

		const article = {
			headline: { default: 'A Headline' },
			summary: 'A summary.',
			firstPublished: '2024-01-02T03:04:05Z',
			bylines: [{ creators: [{ displayName: 'Carol Danvers' }, { displayName: 'Peter Parker' }] }],
			sprinkledBody: {
				content: [
					{ __typename: 'ParagraphBlock', content: [{ __typename: 'TextInline', text: 'Body paragraph ' }, { __typename: 'TextInline', text: 'bold', formats: [{ __typename: 'BoldFormat' }] }] },
					{ __typename: 'ImageBlock', media: { altText: 'Alt', caption: { text: 'Caption' }, credit: 'Credit', crops: [{ renditions: [{ name: 'superJumbo', url: 'https://static01.nyt.com/images/img.jpg', width: 1, height: 1 }] }] } },
				],
			},
		};
		const doc = parseLinkedomHTML(
			`<html><body><script>window.__preloadedData = ${JSON.stringify({ initialData: { data: { article } } })};</script></body></html>`,
		);
		const instance = new Constructor(doc, 'https://www.nytimes.com/2024/01/02/us/politics/article.html', undefined, {});
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentSelector).toBe('[data-defuddle-nyt]');
		expect(output.contentHtml).toBe('');
		expect(output.variables).toMatchObject({
			title: 'A Headline',
			author: 'Carol Danvers, Peter Parker',
			published: '2024-01-02T03:04:05Z',
			description: 'A summary.',
		});
		// The rendered preloaded body is injected into the document
		const injected = doc.querySelector('[data-defuddle-nyt]');
		expect(injected).not.toBeNull();
		expect(injected!.innerHTML).toContain('<p>Body paragraph <strong>bold</strong></p>');
		expect(injected!.innerHTML).toContain('<img src="https://static01.nyt.com/images/img.jpg"');
		expect(injected!.innerHTML).toContain('<figcaption>Caption Credit</figcaption>');
		// extractAsync delegates to extract
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);
	});
});
