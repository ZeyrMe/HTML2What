import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi, type Mock } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type {
	SourceExtractor,
	SourceExtractorConstructor,
	SourceExtractorOptions,
} from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — network-capable concrete extractor batch
 * (youtube / bilibili / c2-wiki).
 *
 * These three concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * deleted legacy `BaseExtractor` base or the legacy `ExtractorOptions`
 * alias; those legacy contracts no longer exist anywhere in production. All three are async-preferring and
 * must keep every network access strictly behind the injected
 * `options.fetch` port.
 */

const MIGRATED_MODULES = [
	'src/extractors/youtube.ts',
	'src/extractors/bilibili.ts',
	'src/extractors/c2-wiki.ts',
] as const;

const OFFLINE_FETCH: typeof globalThis.fetch = (async () => {
	throw new Error('no network in contract tests');
}) as typeof globalThis.fetch;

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

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('RFC-6201 network-capable concrete extractor source contract (batch: youtube/bilibili/c2-wiki)', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('constructors keep the historical four-argument shape and the probes stay offline', async () => {
		// Any accidental global-fetch use during construction, probing, or the
		// sync entry point is a network isolation failure.
		const globalFetch = vi.fn(OFFLINE_FETCH);
		vi.stubGlobal('fetch', globalFetch);
		const options: SourceExtractorOptions = { fetch: OFFLINE_FETCH };

		const youtube = new (await loadModule('src/extractors/youtube.ts'))(
			emptyDocument(),
			'https://www.youtube.com/watch?v=abc123',
			undefined,
			options,
		);
		expect(youtube.canExtract()).toBe(true);
		expect(youtube.canExtractAsync()).toBe(true);
		expect(youtube.prefersAsync()).toBe(true);
		expect(typeof youtube.extract().contentHtml).toBe('string');

		const bilibili = new (await loadModule('src/extractors/bilibili.ts'))(
			emptyDocument(),
			'https://www.bilibili.com/video/BV1contract01',
			undefined,
			options,
		);
		expect(bilibili.canExtract()).toBe(true);
		expect(bilibili.canExtractAsync()).toBe(true);
		expect(bilibili.prefersAsync()).toBe(true);
		// The sync path builds the embed shell only — no API call is attempted.
		const syncOutput = bilibili.extract();
		expect(syncOutput.contentHtml).toContain('player.bilibili.com/player.html');

		const c2 = new (await loadModule('src/extractors/c2-wiki.ts'))(
			emptyDocument(),
			'https://c2.com/wiki?WelcomeVisitors',
			undefined,
			options,
		);
		expect(c2.canExtract()).toBe(false);
		expect(c2.canExtractAsync()).toBe(true);
		expect(c2.prefersAsync()).toBe(true);
		expect(c2.extract()).toEqual({ contentHtml: '' });

		expect(globalFetch).not.toHaveBeenCalled();
	});

	test('async paths stay fail-closed with an offline injected fetch', async () => {
		const { YoutubeExtractor } = await import('../../src/extractors/youtube');
		const { BilibiliExtractor } = await import('../../src/extractors/bilibili');
		const { C2WikiExtractor } = await import('../../src/extractors/c2-wiki');

		const youtube: SourceExtractor = new YoutubeExtractor(
			emptyDocument(),
			'https://www.youtube.com/watch?v=abc123',
			undefined,
			{ fetch: OFFLINE_FETCH },
		);
		const youtubeOutput = await youtube.extractAsync();
		expect(youtubeOutput.contentHtml).toContain('https://www.youtube.com/embed/abc123');

		const bilibili: SourceExtractor = new BilibiliExtractor(
			emptyDocument(),
			'https://www.bilibili.com/video/BV1contract02',
			undefined,
			{ fetch: OFFLINE_FETCH },
		);
		const bilibiliOutput = await bilibili.extractAsync();
		expect(bilibiliOutput.contentHtml).toContain('player.bilibili.com/player.html');

		// c2-wiki propagates a failed fetch instead of swallowing it (historical
		// behavior: `res.json()` rejects on the offline port).
		const c2: SourceExtractor = new C2WikiExtractor(
			emptyDocument(),
			'https://c2.com/wiki?TestPage',
			undefined,
			{ fetch: OFFLINE_FETCH },
		);
		await expect(c2.extractAsync()).rejects.toThrow('no network in contract tests');
	});

	test('youtube renders an existing DOM transcript through both entry points', async () => {
		const { YoutubeExtractor } = await import('../../src/extractors/youtube');
		const Constructor: SourceExtractorConstructor = YoutubeExtractor;
		const doc = parseLinkedomHTML(
			`<html><body>
				<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript">
					<div id="segments-container">
						<ytd-transcript-segment-renderer>
							<div class="segment-timestamp">0:00</div>
							<div class="segment-text">Hello world.</div>
						</ytd-transcript-segment-renderer>
						<ytd-transcript-segment-renderer>
							<div class="segment-timestamp">0:05</div>
							<div class="segment-text">Second line.</div>
						</ytd-transcript-segment-renderer>
					</div>
					<div id="footer">
						<yt-sort-filter-sub-menu-renderer>
							<yt-dropdown-menu><button>English (auto-generated)</button></yt-dropdown-menu>
						</yt-sort-filter-sub-menu-renderer>
					</div>
				</ytd-engagement-panel-section-list-renderer>
			</body></html>`,
		);
		const fetch = vi.fn(OFFLINE_FETCH);
		const instance: SourceExtractor = new Constructor(
			doc,
			'https://www.youtube.com/watch?v=abc123',
			undefined,
			{ fetch },
		);

		const output = instance.extract();
		expect(output.contentHtml).toContain('https://www.youtube.com/embed/abc123');
		expect(output.contentHtml).toContain('Hello world.');
		expect(output.variables?.['transcript']).toContain('Hello world.');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);

		// The existing DOM transcript satisfies the async path without fetch.
		const asyncOutput = await instance.extractAsync();
		expect(asyncOutput.contentHtml).toBe(output.contentHtml);
		expect(fetch).not.toHaveBeenCalled();
	});

	test('bilibili async extraction uses only the injected fetch port', async () => {
		const { BilibiliExtractor } = await import('../../src/extractors/bilibili');
		BilibiliExtractor.transcriptCache.clear();

		const globalFetch = vi.fn(OFFLINE_FETCH);
		vi.stubGlobal('fetch', globalFetch);

		const injected = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('/x/web-interface/view')) {
				return jsonResponse({
					code: 0,
					data: {
						bvid: 'BV1contract03',
						aid: 111,
						title: 'A Bilibili Title',
						desc: 'Video description',
						pic: 'https://i0.hdslb.com/pic.jpg',
						pubdate: 1700000000,
						owner: { name: 'up主' },
						pages: [{ cid: 222, page: 1, part: 'Part One' }],
					},
				});
			}
			if (url.includes('/x/player/wbi/v2')) {
				return jsonResponse({
					code: 0,
					data: {
						subtitle: {
							subtitles: [
								{ lan: 'zh-cn', lan_doc: '中文（自动）', subtitle_url: '//i0.hdslb.com/sub.json', id: 1, is_ai_subtitle: true },
								{ lan: 'en', lan_doc: 'English', subtitle_url: '//i0.hdslb.com/en.json', id: 2 },
							],
						},
					},
				});
			}
			if (url.includes('hdslb.com/sub.json')) {
				return jsonResponse({ body: [{ from: 0, to: 2, content: '你好世界。' }] });
			}
			if (url.includes('hdslb.com/en.json')) {
				return jsonResponse({ body: [{ from: 0, to: 2, content: 'Hello subtitle.' }] });
			}
			throw new Error(`unexpected fetch: ${url}`);
		}) as Mock;

		const instance = new BilibiliExtractor(
			emptyDocument(),
			'https://www.bilibili.com/video/BV1contract03',
			undefined,
			{ fetch: mockFetch(injected) },
		);
		const output = await instance.extractAsync();

		expect(injected).toHaveBeenCalled();
		expect(globalFetch).not.toHaveBeenCalled();
		// Non-AI tracks outrank AI tracks even without a language preference.
		const calls = injected.mock.calls;
		expect(calls.some((call) => String(call[0]).includes('hdslb.com/en.json'))).toBe(true);
		expect(output.contentHtml).toContain('player.bilibili.com/player.html?bvid=BV1contract03');
		expect(output.contentHtml).toContain('Video description');
		expect(output.contentHtml).toContain('Hello subtitle.');
		expect(output.variables).toMatchObject({
			title: 'A Bilibili Title',
			author: 'up主',
			site: 'Bilibili',
			part: 'Part One',
		});
		expect(output.variables?.['language']).toBe('en');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
	});

	test('c2-wiki renders the fetched page through the injected fetch port', async () => {
		const { C2WikiExtractor } = await import('../../src/extractors/c2-wiki');
		const fetch = vi.fn(async () =>
			jsonResponse({ text: 'WikiPage text here.', date: '2024-01-01' }),
		) as Mock;

		const instance = new C2WikiExtractor(
			emptyDocument(),
			'https://c2.com/wiki?TestPage',
			undefined,
			{ fetch: mockFetch(fetch) },
		);
		const output = await instance.extractAsync();

		expect(fetch).toHaveBeenCalledWith('https://c2.com/wiki/remodel/pages/TestPage', expect.objectContaining({ signal: expect.any(AbortSignal) }));
		expect(output.contentHtml).toContain('WikiPage text here.');
		expect(output.contentHtml).toContain('Last edit 2024-01-01');
		expect(output.variables).toMatchObject({ title: 'Test Page', site: 'C2 Wiki', published: '2024-01-01' });
	});
});

function jsonResponse(payload: unknown): Response {
	return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
}

/** Bridge a mock function to the fetch port with a single assertion. */
function mockFetch(fn: unknown): typeof globalThis.fetch {
	return fn as typeof globalThis.fetch;
}
