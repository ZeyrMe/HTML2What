import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { fetchPage, DEFAULT_UA } from '../src/fetch';

const HTML = '<html><head></head><body>hello</body></html>';

function mockFetch(contentType: string) {
	vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(HTML, { headers: { 'content-type': contentType } })));
}

beforeEach(() => {
	// Ensure fetchPage uses the mocked global fetch, not a real proxy
	vi.stubEnv('HTTPS_PROXY', '');
	vi.stubEnv('https_proxy', '');
	vi.stubEnv('HTTP_PROXY', '');
	vi.stubEnv('http_proxy', '');
	vi.stubEnv('ALL_PROXY', '');
	vi.stubEnv('all_proxy', '');
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('fetchPage charset handling', () => {
	test('handles trailing comma in charset (charset=utf-8,)', async () => {
		mockFetch('text/html; charset=utf-8,');
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('hello');
	});

	test('handles quoted charset (charset="utf-8")', async () => {
		mockFetch('text/html; charset="utf-8"');
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('hello');
	});
});

test('fetchPage aborts and cancels an oversized chunked response', async () => {
	const cancel = vi.fn();
	let signal: AbortSignal | null | undefined;
	vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
		signal = init.signal;
		return new Response(new ReadableStream<Uint8Array>({
			pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
			cancel,
		}), { headers: { 'content-type': 'text/html' } });
	}));
	await expect(fetchPage('https://example.test', DEFAULT_UA)).rejects.toThrow('too large');
	expect(cancel).toHaveBeenCalledOnce();
	expect(signal?.aborted).toBe(true);
});

describe('fetchPage hostile charset labels (RFC-4103 response parsing)', () => {
	test('unsupported content-type charset label falls back to UTF-8 instead of throwing', async () => {
		mockFetch('text/html; charset=x-bogus-charset');
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('hello');
	});

	test('unsupported <meta charset> label falls back to UTF-8 instead of throwing', async () => {
		const html = '<html><head><meta charset="xz-not-a-charset"></head><body>meta hello</body></html>';
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { headers: { 'content-type': 'text/html' } })));
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('meta hello');
	});
});
