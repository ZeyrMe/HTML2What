import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/api/node', () => ({ read: vi.fn() }));
import { read } from '../../src/api/node';
import { convertToMarkdown } from '../src/convert';

describe('worker platform network safety', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(read).mockResolvedValue({ status: 'failure', error: { code: 'READ_FAILED', message: 'empty', issues: [] }, issues: [] });
	});
	afterEach(() => vi.unstubAllGlobals());

	it('keeps oEmbed metadata inside text and JSON data contexts', async () => {
		const hostile = '</title><script>attack()</script></script><img src=x>';
		vi.stubGlobal('fetch', vi.fn(async () => Response.json({ title: hostile, author_name: hostile })));
		await convertToMarkdown('https://www.youtube.com/watch?v=abcdefghijk');
		const html = vi.mocked(read).mock.calls[0]?.[0];
		expect(typeof html).toBe('string');
		expect(html).not.toContain(hostile);
		expect(html).toContain('&lt;/title&gt;');
		expect(html).toContain('\\u003c/script>');
	});

	it.each([503, 200])('cancels discarded or oversized oEmbed response (%s)', async status => {
		const cancel = vi.fn();
		const response = new Response(new ReadableStream({ cancel }), {
			status,
			headers: { 'Content-Length': String(6 * 1024 * 1024) },
		});
		vi.stubGlobal('fetch', vi.fn(async () => response));
		await convertToMarkdown('https://www.youtube.com/watch?v=abcdefghijk');
		expect(cancel).toHaveBeenCalledOnce();
		expect(read).toHaveBeenCalledOnce();
	});

	it.each(['http://127.0.0.1/admin', 'https://reddit.com.evil.test/', 'https://user:pass@reddit.com/'])(
		'does not follow a share-link redirect outside the Reddit boundary: %s', async location => {
			const cancel = vi.fn();
			const fetchMock = vi.fn(async () => new Response(new ReadableStream({ cancel }), { status: 302, headers: { Location: location } }));
			vi.stubGlobal('fetch', fetchMock);
			await convertToMarkdown('https://www.reddit.com/r/test/s/share');
			expect(fetchMock).toHaveBeenCalledOnce();
			expect(cancel).toHaveBeenCalledOnce();
			expect(vi.mocked(read).mock.calls[0]?.[1]?.url).toBe('https://www.reddit.com/r/test/s/share');
		},
	);

	it('cancels every share-link response and retains a valid final URL', async () => {
		const cancel = vi.fn();
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 302, headers: { Location: '/r/test/comments/123' } }))
			.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
		vi.stubGlobal('fetch', fetchMock);
		await convertToMarkdown('https://www.reddit.com/r/test/s/share');
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(cancel).toHaveBeenCalledTimes(2);
		expect(vi.mocked(read).mock.calls[0]?.[1]?.url).toBe('https://www.reddit.com/r/test/comments/123');
	});
});
