import { expect, test } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

test.each([
	'https://notx.com/user/status/123',
	'https://x.com.evil.test/user/status/123',
	'https://notyoutube.com/watch?v=abc123',
	'https://youtube.com.evil.test/watch?v=abc123',
	'https://evil.test/youtube.com/watch?v=abc123',
	'https://evil.test/?next=https://youtube.com/watch?v=abc123',
	'https://www.bilibili.com.evil.test/video/BV1contract01',
	'https://evil.test/www.bilibili.com/video/BV1contract01',
	'https://notreddit.com/r/test/comments/123/test',
])('does not select a network extractor for a spoofed platform URL: %s', url => {
	const doc = parseLinkedomHTML('<html><body></body></html>');
	expect(ExtractorRegistry.findAsyncExtractor(doc, url)).toBeNull();
});

test.each([
	['https://www.x.com/user/status/123', 'XOembedExtractor'],
	['https://www.youtube.com/watch?v=abc123', 'YoutubeExtractor'],
	['https://youtu.be/abc123', 'YoutubeExtractor'],
	['https://www.bilibili.com/video/BV1contract01', 'BilibiliExtractor'],
	['https://www.reddit.com/r/test/comments/123/test', 'RedditExtractor'],
])('keeps platform subdomains working: %s', (url, name) => {
	const doc = parseLinkedomHTML('<html><body></body></html>');
	expect(ExtractorRegistry.findAsyncExtractor(doc, url)?.constructor.name).toBe(name);
});
