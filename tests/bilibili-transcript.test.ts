import { describe, test, expect, vi } from 'vitest';
import { BilibiliExtractor } from '../src/extractors/bilibili';
import type { SourceExtractorOptions } from '../src/sources/contracts';
import { parseDocument } from './helpers';

function createExtractor(
	html = '<html><body></body></html>',
	url = 'https://www.bilibili.com/video/BV1nNkFBMEDS',
	options?: SourceExtractorOptions,
): BilibiliExtractor {
	const doc = parseDocument(html, url);
	return new BilibiliExtractor(doc, url, undefined, options);
}

function expectValue<T>(value: T | null | undefined, message: string): T {
	expect(value, message).toBeDefined();
	if (value === null || value === undefined) throw new Error(message);
	return value;
}

describe('BilibiliExtractor — canExtract / getBvid', () => {
	test('canExtract returns true for valid bilibili video URL', () => {
		expect(createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS').canExtract()).toBe(true);
	});

	test('canExtract returns false for non-bilibili URL', () => {
		expect(createExtractor(undefined, 'https://www.youtube.com/watch?v=test').canExtract()).toBe(false);
	});

	test('canExtract returns false for bilibili URL without BV id', () => {
		expect(createExtractor(undefined, 'https://www.bilibili.com/').canExtract()).toBe(false);
	});

	test('getBvid extracts BV id from pathname', () => {
		expect(createExtractor().getBvid()).toBe('BV1nNkFBMEDS');
	});

	test('getBvid extracts BV id with trailing slash', () => {
		const e = createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS/');
		expect(e.getBvid()).toBe('BV1nNkFBMEDS');
	});

	test('getBvid returns empty for URL without BV id', () => {
		expect(createExtractor(undefined, 'https://www.bilibili.com/bangumi/play/ep123').getBvid()).toBe('');
	});
});

describe('BilibiliExtractor — getPageNumber', () => {
	test('defaults to page 1', () => {
		expect(createExtractor().getPageNumber()).toBe(1);
	});

	test('extracts page number from ?p=2', () => {
		expect(createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS?p=2').getPageNumber()).toBe(2);
	});

	test('clamps invalid page numbers to 1', () => {
		expect(createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS?p=0').getPageNumber()).toBe(1);
		expect(createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS?p=-1').getPageNumber()).toBe(1);
		expect(createExtractor(undefined, 'https://www.bilibili.com/video/BV1nNkFBMEDS?p=abc').getPageNumber()).toBe(1);
	});
});

describe('BilibiliExtractor — normalizeSubtitleUrl', () => {
	test('normalizes protocol-relative URL', () => {
		const r = expectValue(
			createExtractor().normalizeSubtitleUrl('//i0.hdslb.com/bfs/subtitle/foo.json'),
			'Expected normalized subtitle URL',
		);
		expect(r.href).toBe('https://i0.hdslb.com/bfs/subtitle/foo.json');
	});

	test('accepts https URL', () => {
		const r = expectValue(
			createExtractor().normalizeSubtitleUrl('https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123'),
			'Expected HTTPS subtitle URL',
		);
		expect(r.protocol).toBe('https:');
	});

	test('rejects http URL', () => {
		expect(createExtractor().normalizeSubtitleUrl('http://i0.hdslb.com/bfs/subtitle/foo.json')).toBeNull();
	});

	test('returns null for empty/whitespace', () => {
		expect(createExtractor().normalizeSubtitleUrl('')).toBeNull();
		expect(createExtractor().normalizeSubtitleUrl('   ')).toBeNull();
	});

	test('returns null for invalid URL', () => {
		expect(createExtractor().normalizeSubtitleUrl('not a url')).toBeNull();
	});
});

describe('BilibiliExtractor — isAllowedSubtitleHost', () => {
	test('allows .hdslb.com hosts', () => {
		expect(createExtractor().isAllowedSubtitleHost(new URL('https://i0.hdslb.com/bfs/subtitle/foo.json'))).toBe(true);
	});

	test('allows .bilibili.com hosts', () => {
		expect(createExtractor().isAllowedSubtitleHost(new URL('https://api.bilibili.com/x/v2/subtitle'))).toBe(true);
	});

	test('rejects unrelated host', () => {
		expect(createExtractor().isAllowedSubtitleHost(new URL('https://evil.com/subtitle.json'))).toBe(false);
	});
});

describe('BilibiliExtractor — parseSubtitleJson', () => {
	test('parses valid subtitle JSON', () => {
		const r = expectValue(createExtractor().parseSubtitleJson({
			body: [{ from: 0, to: 3, content: 'Hello world.' }, { from: 3, to: 6, content: 'Second line.' }],
		}), 'Expected parsed transcript');
		expect(r.text).toContain('Hello world.');
		expect(r.html).toContain('<h2>Transcript</h2>');
	});

	test('returns undefined for empty body', () => {
		expect(createExtractor().parseSubtitleJson({ body: [] })).toBeUndefined();
		expect(createExtractor().parseSubtitleJson({})).toBeUndefined();
	});

	test('filters out lines with no text or non-numeric from', () => {
		const r = expectValue(createExtractor().parseSubtitleJson({
			body: [{ from: 'bad', content: 'X' }, { from: 0, content: '' }, { from: 6, to: 9, content: 'Valid.' }],
		}), 'Expected valid subtitle lines to survive');
		expect(r.text).toContain('Valid.');
	});

	test('sorts lines by start time', () => {
		const r = expectValue(createExtractor().parseSubtitleJson({
			body: [{ from: 5, to: 8, content: 'Second.' }, { from: 0, to: 3, content: 'First.' }],
		}), 'Expected sorted transcript');
		expect(r.text.split('\n')[0]).toContain('First.');
	});
});

describe('BilibiliExtractor — concatTranscriptText', () => {
	test('joins CJK without space', () => {
		expect(createExtractor().concatTranscriptText('你好', '世界')).toBe('你好世界');
	});
	test('joins alphanumeric with space', () => {
		expect(createExtractor().concatTranscriptText('hello', 'world')).toBe('hello world');
	});
	test('handles empty strings', () => {
		expect(createExtractor().concatTranscriptText('', 'hello')).toBe('hello');
		expect(createExtractor().concatTranscriptText('hello', '')).toBe('hello');
	});
});

describe('BilibiliExtractor — groupSubtitleLines', () => {
	test('groups adjacent lines within gap threshold', () => {
		const groups = createExtractor().groupSubtitleLines([
			{ start: 0, end: 3, text: 'Hello' }, { start: 3, end: 6, text: 'world.' },
		]);
		expect(groups).toHaveLength(1);
		expect(expectValue(groups[0], 'Expected first subtitle group').text).toBe('Hello world.');
	});

	test('splits on long gap', () => {
		const groups = createExtractor().groupSubtitleLines([
			{ start: 0, end: 3, text: 'First.' }, { start: 30, end: 33, text: 'Second.' },
		]);
		expect(groups).toHaveLength(2);
		expect(expectValue(groups[1], 'Expected second subtitle group').speakerChange).toBe(true);
	});

	test('splits when group exceeds max duration', () => {
		const lines = Array.from({ length: 16 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: `Line ${i}.` }));
		const groups = createExtractor().groupSubtitleLines(lines);
		expect(groups.length).toBeGreaterThan(1);
	});
});

describe('BilibiliExtractor — pickSubtitleTrack', () => {
	test('prefers zh-cn when no preference', () => {
		const picked = expectValue(createExtractor().pickSubtitleTrack([
			{ lan: 'en', subtitle_url: 'https://i0.hdslb.com/en.json', id: 1 },
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/zh.json', id: 2 },
		]), 'Expected preferred subtitle track');
		expect(picked.lan).toBe('zh-cn');
	});

	test('prefers human over AI subtitle', () => {
		const picked = expectValue(createExtractor().pickSubtitleTrack([
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/ai.json', id: 1, is_ai_subtitle: true },
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/human.json', id: 2, is_ai_subtitle: false },
		]), 'Expected human subtitle track');
		expect(picked.id).toBe(2);
	});

	test('respects explicit language preference', () => {
		const e = createExtractor(undefined, undefined, { language: 'en' });
		const picked = expectValue(e.pickSubtitleTrack([
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/zh.json', id: 1 },
			{ lan: 'en', subtitle_url: 'https://i0.hdslb.com/en.json', id: 2 },
		], e.normalizeLanguageCode(e.extractorOptions.language)), 'Expected English subtitle track');
		expect(picked.lan).toBe('en');
	});

	test('falls back to base language match', () => {
		const e = createExtractor(undefined, undefined, { language: 'zh-TW' });
		const picked = expectValue(e.pickSubtitleTrack([
			{ lan: 'en', subtitle_url: 'https://i0.hdslb.com/en.json', id: 1 },
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/zh.json', id: 2 },
		], e.normalizeLanguageCode(e.extractorOptions.language)), 'Expected base-language subtitle track');
		expect(picked.lan).toBe('zh-cn');
	});

	test('returns undefined for empty tracks', () => {
		expect(createExtractor().pickSubtitleTrack([])).toBeUndefined();
	});

	test('detects AI from lan_doc', () => {
		const picked = expectValue(createExtractor().pickSubtitleTrack([
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/ai.json', lan_doc: '中文（AI生成）', id: 1 },
			{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/human.json', lan_doc: '中文', id: 2 },
		]), 'Expected non-AI subtitle track');
		expect(picked.id).toBe(2);
	});
});

describe('BilibiliExtractor — parseSubtitleTracks', () => {
	test('parses from data.subtitle.subtitles', () => {
		const tracks = createExtractor().parseSubtitleTracks({
			data: { subtitle: { subtitles: [{ lan: 'zh-cn', subtitle_url: 'https://i0.hdslb.com/zh.json', id: 1 }] } },
		});
		expect(tracks).toHaveLength(1);
		expect(expectValue(tracks[0], 'Expected parsed subtitle track').lan).toBe('zh-cn');
	});

	test('parses from data.subtitle.list', () => {
		const tracks = createExtractor().parseSubtitleTracks({
			data: { subtitle: { list: [{ lan: 'en', subtitle_url: 'https://i0.hdslb.com/en.json', id: 2 }] } },
		});
		expect(tracks).toHaveLength(1);
		expect(expectValue(tracks[0], 'Expected parsed list subtitle track').lan).toBe('en');
	});

	test('returns empty for missing data', () => {
		expect(createExtractor().parseSubtitleTracks({})).toEqual([]);
	});

	test('filters out tracks without lan or subtitle_url', () => {
		const tracks = createExtractor().parseSubtitleTracks({
			data: { subtitle: { subtitles: [
				{ lan: '', subtitle_url: 'https://i0.hdslb.com/x.json' },
				{ lan: 'zh-cn', subtitle_url: '' },
				{ lan: 'en', subtitle_url: 'https://i0.hdslb.com/en.json', id: 3 },
			] } },
		});
		expect(tracks).toHaveLength(1);
		expect(expectValue(tracks[0], 'Expected filtered subtitle track').lan).toBe('en');
	});
});

describe('BilibiliExtractor — extractAsync', () => {
	test('returns result with transcript from mocked API', async () => {
		const e = createExtractor();
		e.fetchViewData = vi.fn().mockResolvedValue({
			bvid: 'BV1nNkFBMEDS', aid: 123, title: 'Test Video', desc: 'Desc',
			pic: 'https://i0.hdslb.com/cover.jpg', pubdate: 1700000000,
			owner: { name: 'TestAuthor' },
			pages: [{ cid: 456, page: 1, part: 'Part 1', duration: 120 }],
		});
		e.fetchTranscript = vi.fn().mockResolvedValue({
			html: '<div class="bilibili transcript"><h2>Transcript</h2><p class="transcript-segment"><strong><span class="timestamp" data-timestamp="0">0:00</span></strong> · 你好世界</p></div>',
			text: '**0:00** · 你好世界',
			languageCode: 'zh-cn',
		});

		const result = await e.extractAsync();
		const variables = expectValue(result.variables, 'Expected Bilibili result variables');
		expect(variables.title).toBe('Test Video');
		expect(variables.author).toBe('TestAuthor');
		expect(variables.site).toBe('Bilibili');
		expect(variables.transcript).toContain('你好世界');
		expect(variables.language).toBe('zh-cn');
		expect(result.contentHtml).toContain('<iframe');
		expect(result.contentHtml).toContain('player.bilibili.com');
	});

	test('returns result without transcript when no tracks', async () => {
		// Clear static cache to avoid leakage from previous tests
		BilibiliExtractor.transcriptCache.clear();
		const e = createExtractor(undefined, 'https://www.bilibili.com/video/BV1DIFFERENT');
		e.fetchViewData = vi.fn().mockResolvedValue({
			bvid: 'BV1DIFFERENT', aid: 999, title: 'No Sub', owner: { name: 'Auth' },
			pages: [{ cid: 789, page: 1 }],
		});
		e.fetchPlayerV2 = vi.fn().mockResolvedValue({ tracks: [], code: 0 });

		const result = await e.extractAsync();
		const variables = expectValue(result.variables, 'Expected Bilibili result variables');
		expect(variables.title).toBe('No Sub');
		expect(variables.transcript).toBeUndefined();
	});

	test('returns empty result when fetchViewData fails', async () => {
		const e = createExtractor();
		e.fetchViewData = vi.fn().mockResolvedValue(undefined);

		const result = await e.extractAsync();
		const variables = expectValue(result.variables, 'Expected empty Bilibili result variables');
		expect(variables.title).toBeFalsy();
		expect(variables.transcript).toBeUndefined();
	});

	test('prefersAsync returns true', () => {
		expect(createExtractor().prefersAsync()).toBe(true);
	});

	test('extract returns result without transcript (sync path)', () => {
		const result = createExtractor().extract();
		expect(result).toBeDefined();
		expect(result.contentHtml).toBeDefined();
	});
});
