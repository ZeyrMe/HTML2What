import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — Twitter (X) concrete extractor batch.
 *
 * The concrete extractor implements the closed `SourceExtractor` contract
 * (src/sources/contracts.ts) directly and must not depend on the legacy
 * `BaseExtractor` base (`src/extractors/_base.ts`) or the legacy
 * `ExtractorOptions` alias. The base stays in place only for the remaining
 * not-yet-migrated concrete extractors.
 */

const MODULE = 'src/extractors/twitter.ts';

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

function tweetCell(handle: string, fullName: string, text: string, extra = ''): string {
	return `<div data-testid="cellInnerDiv"><article data-testid="tweet">
		<div data-testid="User-Name">
			<a href="/${handle}"><span>${fullName}</span></a>
			<a href="/${handle}">@${handle}</a>
			<a href="/${handle}/status/1"><time datetime="2024-01-02T03:04:05.000Z">Jan 2</time></a>
		</div>
		<div data-testid="tweetText">${text}</div>
		${extra}
	</article></div>`;
}

describe('RFC-6201 twitter concrete extractor source contract', () => {
	test(`${MODULE} never references the legacy base or legacy option alias`, () => {
		const source = readFileSync(fileURLToPath(new URL(`../../${MODULE}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the extractor is structurally a source extractor with default async behavior', async () => {
		const { TwitterExtractor } = await import('../../src/extractors/twitter');
		const Constructor: SourceExtractorConstructor = TwitterExtractor;
		const instance: SourceExtractor = new Constructor(
			emptyDocument(),
			'https://x.com/alice/status/1',
			undefined,
			{},
		);
		expect(instance.canExtract()).toBe(false);
		expect(instance.canExtractAsync()).toBe(false);
		expect(instance.prefersAsync()).toBe(false);
		expect(instance.constructor.name).toBe('TwitterExtractor');
		const asyncOutput = instance.extractAsync();
		// Fail-closed: with no main tweet the async default delegates to the
		// sync path, which refuses rather than fabricating content.
		await expect(asyncOutput).rejects.toThrow('missing the main tweet');
	});

	test('probe, thread/reply extraction, quoted post, replies toggle and permalink', async () => {
		const { TwitterExtractor } = await import('../../src/extractors/twitter');
		const Constructor: SourceExtractorConstructor = TwitterExtractor;
		const miss = new Constructor(emptyDocument(), 'https://x.com/alice/status/1');
		expect(miss.canExtract()).toBe(false);

		const doc = parseLinkedomHTML(`<html><body>
			<h2>Post</h2>
			<section>
				${tweetCell('alice', 'Alice', 'Main post <a href="/bob">@bob</a> look')}
				${tweetCell('alice', 'Alice', 'Thread follow-up', '<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/abc?format=jpg&amp;name=small" alt="A photo"></div>')}
				${tweetCell('bob', 'Bob', 'A reply', `<div aria-labelledby="qid__label"><div data-testid="User-Name"><span>Carol</span> @carol · Jan 2</div><div data-testid="tweetText">Quoted text</div></div>`)}
			</section>
			<h2>Discover more</h2>
			<div data-testid="cellInnerDiv"><article data-testid="tweet"><div data-testid="User-Name"><a href="/spam">@spam</a></div><div data-testid="tweetText">Beyond the boundary</div></article></div>
		</body></html>`);

		const instance = new Constructor(doc, 'https://x.com/alice/status/1234567890');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();

		// Main post + thread self-reply joined by a rule
		expect(output.contentHtml).toContain('Main post');
		expect(output.contentHtml).toContain('Thread follow-up');
		expect(output.contentHtml).toContain('<hr>');
		// Image upgraded to the large variant
		expect(output.contentHtml).toContain('name=large');
		// Quoted post inside the reply is preserved
		expect(output.contentHtml).toContain('Quoted text');
		expect(output.contentHtml).toContain('Carol');
		// Reply by another user is a comment
		expect(output.contentHtml).toContain('A reply');
		// "Discover more" boundary stops the conversation
		expect(output.contentHtml).not.toContain('Beyond the boundary');
		expect(output.extractedContent).toMatchObject({ tweetId: '1234567890', tweetAuthor: '@alice' });
		expect(output.variables).toMatchObject({
			title: 'Post by @alice on X',
			author: '@alice',
			site: 'X (Twitter)',
			description: 'Main post @bob look',
		});
		// extractAsync delegates to extract
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);

		// includeReplies: false suppresses comments
		const noReplies = new Constructor(
			parseLinkedomHTML(doc.documentElement.outerHTML),
			'https://x.com/alice/status/1234567890',
			undefined,
			{ includeReplies: false },
		);
		const noRepliesOutput = noReplies.extract();
		expect(noRepliesOutput.contentHtml).toContain('Main post');
		expect(noRepliesOutput.contentHtml).not.toContain('A reply');
	});
});
