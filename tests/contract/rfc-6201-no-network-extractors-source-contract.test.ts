import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — no-network sync concrete extractor batch
 * (medium / gmail / hackernews).
 *
 * These three concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * legacy `BaseExtractor` base (`src/extractors/_base.ts`) or the legacy
 * `ExtractorOptions` alias. The base stays in place only for the remaining
 * not-yet-migrated concrete extractors.
 */

const MIGRATED_MODULES = [
	'src/extractors/medium.ts',
	'src/extractors/gmail.ts',
	'src/extractors/hackernews.ts',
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

describe('RFC-6201 no-network sync concrete extractor source contract (batch: medium/gmail/hackernews)', () => {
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

	test('medium probe, schema.org publication fallback and article-selector handoff', async () => {
		const { MediumExtractor } = await import('../../src/extractors/medium');
		const Constructor: SourceExtractorConstructor = MediumExtractor;
		const miss = new Constructor(emptyDocument(), 'https://medium.com/p/abc');
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(
			`<html><head>
				<meta property="og:site_name" content="Medium">
			</head><body>
				<article>
					<h1 data-testid="storyTitle">The Story Title</h1>
					<p data-testid="authorName">Alice</p>
					<span data-testid="storyReadTime">5 min read</span>
					<p class="pw-subtitle-paragraph">The subtitle text</p>
					<a href="https://medium.com/plans"><div>Upgrade</div></a>
					<div data-testid="post-preview">related</div>
					<button data-testid="Clap">clap</button>
					<figure><div role="button"><img src="x.png"></div></figure>
					<p>First real paragraph of the story body.</p>
				</article>
			</body></html>`,
		);
		const schemaOrgData = { publisher: { name: 'Engineering Weekly' } };
		const instance: SourceExtractor = new Constructor(doc, 'https://medium.com/p/abc', schemaOrgData);
		expect(instance.canExtract()).toBe(true);

		const output = instance.extract();
		expect(output.contentSelector).toBe('article');
		expect(output.variables?.['title']).toBe('The Story Title');
		expect(output.variables?.['author']).toBe('Alice');
		expect(output.variables?.['site']).toBe('Engineering Weekly');
		expect(output.variables?.['description']).toBe('The subtitle text');

		// DOM cleaning ran on the live article: promo wrapper, preview, clap
		// button and read time are gone; the role="button" image wrapper is
		// unwrapped so the pipeline keeps the image.
		const article = doc.querySelector('article');
		expect(article?.querySelector('[data-testid="post-preview"]')).toBeNull();
		expect(article?.querySelector('[data-testid="Clap"]')).toBeNull();
		expect(article?.querySelector('[data-testid="storyReadTime"]')).toBeNull();
		expect(article?.querySelector('a[href*="medium.com/plans"]')).toBeNull();
		expect(article?.querySelector('figure [role="button"]')).toBeNull();
		expect(article?.querySelector('figure img')).not.toBeNull();
	});

	test('gmail thread extraction, quote stripping and includeReplies=false', async () => {
		const { GmailExtractor } = await import('../../src/extractors/gmail');
		const Constructor: SourceExtractorConstructor = GmailExtractor;
		const miss = new Constructor(emptyDocument(), 'https://mail.google.com/');
		expect(miss.canExtract()).toBe(false);

		const html = `<html><head><title>Quarterly plan - me@example.com - Gmail</title></head><body>
			<h2 class="hP">Quarterly plan</h2>
			<div class="adn ads">
				<div class="gD" name="Alice Sender" email="alice@example.com">Alice Sender</div>
				<span class="g3" title="May 13, 2026, 11:02 PM">May 13</span>
				<div class="a3s"><p>First message body.</p><div class="gmail_quote"><p>On May 12 wrote:</p></div></div>
			</div>
			<div class="adn ads">
				<div class="gD" name="Bob Reply" email="bob@example.com">Bob Reply</div>
				<span class="g3" title="May 14, 2026, 9:00 AM">May 14</span>
				<div class="a3s"><p>Second message body.</p></div>
			</div>
		</body></html>`;

		const defaultInstance: SourceExtractor = new Constructor(
			parseLinkedomHTML(html),
			'https://mail.google.com/mail/u/0/#inbox/1',
		);
		expect(defaultInstance.canExtract()).toBe(true);
		const output = defaultInstance.extract();
		expect(output.extractedContent?.['messageCount']).toBe('2');
		expect(output.extractedContent?.['postAuthor']).toBe('alice@example.com');
		expect(output.variables?.['title']).toBe('Quarterly plan');
		expect(output.variables?.['author']).toBe('Alice Sender');
		expect(output.variables?.['site']).toBe('Gmail');
		expect(output.variables?.['published']).toBe('2026-05-13');
		expect(output.contentHtml).toContain('First message body.');
		expect(output.contentHtml).toContain('Bob Reply');
		expect(output.contentHtml).not.toContain('gmail_quote');

		// includeReplies === false keeps only the first message.
		const firstOnly: SourceExtractor = new Constructor(
			parseLinkedomHTML(html),
			'https://mail.google.com/mail/u/0/#inbox/1',
			undefined,
			{ includeReplies: false },
		);
		const firstOutput = firstOnly.extract();
		expect(firstOutput.extractedContent?.['messageCount']).toBe('2');
		expect(firstOutput.contentHtml).toContain('First message body.');
		expect(firstOutput.contentHtml).not.toContain('Second message body.');
	});

	test('hackernews post and comment extraction, post id from url, includeReplies=false', async () => {
		const { HackerNewsExtractor } = await import('../../src/extractors/hackernews');
		const Constructor: SourceExtractorConstructor = HackerNewsExtractor;
		const miss = new Constructor(emptyDocument(), 'https://news.ycombinator.com/item?id=1');
		expect(miss.canExtract()).toBe(false);

		const postHtml = `<html><head><title>Show HN: Thing | Hacker News</title></head><body>
			<table><tbody>
			<tr class="fatitem"><td><table><tbody>
			<tr class="athing" id="12345"><span class="titleline"><a href="https://example.com">Show HN: Thing</a></span></tr>
			<tr><td class="subtext"><span class="score">42 points</span> by <a class="hnuser">alice</a>
				<span class="age" title="2026-05-13T10:00:00Z">1 day ago</span></td></tr>
			<tr class="comtr" id="c1"><td class="ind"><img src="s.gif" width="0"></td>
				<td><span class="comhead"><a class="hnuser">bob</a></span>
				<div class="commtext">A comment about it.</div></td></tr>
			<tr class="comtr" id="c2"><td class="ind"><img src="s.gif" width="40"></td>
				<td><span class="comhead"><a class="hnuser">carol</a></span>
				<div class="commtext">A nested reply.</div></td></tr>
			</tbody></table></td></tr>
			</tbody></table>
		</body></html>`;

		const instance: SourceExtractor = new Constructor(
			parseLinkedomHTML(postHtml),
			'https://news.ycombinator.com/item?id=12345',
		);
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.extractedContent?.['postId']).toBe('12345');
		expect(output.extractedContent?.['postAuthor']).toBe('alice');
		expect(output.variables?.['title']).toBe('Show HN: Thing');
		expect(output.variables?.['published']).toBe('2026-05-13');
		expect(output.contentHtml).toContain('https://example.com');
		expect(output.contentHtml).toContain('A comment about it.');
		expect(output.contentHtml).toContain('A nested reply.');

		// includeReplies === false drops the comment tree but keeps the post.
		const noReplies: SourceExtractor = new Constructor(
			parseLinkedomHTML(postHtml),
			'https://news.ycombinator.com/item?id=12345',
			undefined,
			{ includeReplies: false },
		);
		const postOnly = noReplies.extract();
		expect(postOnly.contentHtml).toContain('https://example.com');
		expect(postOnly.contentHtml).not.toContain('A comment about it.');

		// Listing pages (no .fatitem, multiple story rows) extract a list.
		const listingHtml = `<html><head><title>New Links | Hacker News</title></head><body>
			<table><tbody>
			<tr class="athing" id="1"><span class="titleline"><a href="https://a.example">Story A</a></span></tr>
			<tr><td class="subtext"><span class="score">5 points</span> by <a class="hnuser">dan</a></td></tr>
			<tr class="athing" id="2"><span class="titleline"><a href="https://b.example">Story B</a> <small>(b.example)</small></span></tr>
			<tr><td class="subtext">...</td></tr>
			</tbody></table>
		</body></html>`;
		const listing: SourceExtractor = new Constructor(
			parseLinkedomHTML(listingHtml),
			'https://news.ycombinator.com/news',
		);
		expect(listing.canExtract()).toBe(true);
		const listingOutput = listing.extract();
		expect(listingOutput.variables?.['title']).toBe('New Links');
		expect(listingOutput.variables?.['site']).toBe('Hacker News');
		expect(listingOutput.contentHtml).toContain('Story A');
		expect(listingOutput.contentHtml).toContain('Story B');
	});
});
