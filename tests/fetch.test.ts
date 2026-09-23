import { describe, test, expect, vi, afterEach, beforeEach } from 'vitest';
import { fetchPage, DEFAULT_UA } from '../src/fetch';

const HTML = '<html><head></head><body>hello</body></html>';

function mockFetch(contentType: string) {
	const buffer = new TextEncoder().encode(HTML).buffer;
	vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
		ok: true,
		headers: { get: (h: string) => h === 'content-type' ? contentType : null },
		arrayBuffer: () => Promise.resolve(buffer),
	}));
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

describe('fetchPage hostile charset labels (RFC-4103 response parsing)', () => {
	test('unsupported content-type charset label falls back to UTF-8 instead of throwing', async () => {
		mockFetch('text/html; charset=x-bogus-charset');
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('hello');
	});

	test('unsupported <meta charset> label falls back to UTF-8 instead of throwing', async () => {
		const html = '<html><head><meta charset="xz-not-a-charset"></head><body>meta hello</body></html>';
		const buffer = new TextEncoder().encode(html).buffer;
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
			ok: true,
			headers: { get: (h: string) => h === 'content-type' ? 'text/html' : null },
			arrayBuffer: () => Promise.resolve(buffer),
		}));
		await expect(fetchPage('https://example.com', DEFAULT_UA)).resolves.toContain('meta hello');
	});
});
