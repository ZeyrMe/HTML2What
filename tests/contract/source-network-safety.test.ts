import { expect, test, vi } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { YoutubeExtractor } from '../../src/extractors/youtube';
import { BilibiliExtractor } from '../../src/extractors/bilibili';
import { C2WikiExtractor } from '../../src/extractors/c2-wiki';
import { XOembedExtractor } from '../../src/extractors/x-oembed';
import { RedditExtractor } from '../../src/extractors/reddit';
import type { SourceExtractorOptions } from '../../src/sources/contracts';

const cases = [
	['youtube', (doc: Document, options: SourceExtractorOptions) => new YoutubeExtractor(doc, 'https://youtube.com/watch?v=test123', undefined, options).fetchPlayerData('test123')],
	['bilibili', (doc: Document, options: SourceExtractorOptions) => new BilibiliExtractor(doc, 'https://bilibili.com/video/BV1test', undefined, options).fetchViewData('BV1test')],
	['c2', (doc: Document, options: SourceExtractorOptions) => new C2WikiExtractor(doc, 'https://c2.com/wiki?TestPage', undefined, options).extractAsync()],
	['x', (doc: Document, options: SourceExtractorOptions) => new XOembedExtractor(doc, 'https://x.com/test/status/123', undefined, options).extractAsync()],
	['reddit', (doc: Document, options: SourceExtractorOptions) => new RedditExtractor(doc, 'https://reddit.com/r/test/comments/123/test', undefined, options).extractAsync()],
] as const;

test.each(cases)('%s bounds response bodies and always supplies a deadline', async (_name, run) => {
	const cancel = vi.fn();
	const request = vi.fn<typeof fetch>(async () => new Response(new ReadableStream({ cancel }), {
		headers: { 'content-length': String(6 * 1024 * 1024) },
	}));
	await run(parseLinkedomHTML('<html><body></body></html>'), { fetch: request }).catch(() => undefined);
	expect(request).toHaveBeenCalled();
	expect(cancel).toHaveBeenCalledTimes(request.mock.calls.length);
	for (const [, init] of request.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
});

test.each(cases)('%s cancels discarded HTTP error bodies', async (_name, run) => {
	const cancel = vi.fn();
	const request = vi.fn<typeof fetch>(async () => new Response(new ReadableStream({ cancel }), { status: 503 }));
	await run(parseLinkedomHTML('<html><body></body></html>'), { fetch: request }).catch(() => undefined);
	expect(request).toHaveBeenCalled();
	expect(cancel).toHaveBeenCalledTimes(request.mock.calls.length);
});
