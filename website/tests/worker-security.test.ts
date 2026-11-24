import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/polyfill', () => ({}));
vi.mock('../src/convert', () => ({
	convertToHtml: vi.fn(),
	convertToMarkdown: vi.fn(),
	formatResponse: (_result: unknown, source: string) => source,
	parseHtml: vi.fn(),
}));

import worker from '../src/index';
import { convertToHtml, convertToMarkdown, parseHtml } from '../src/convert';

const apiKey = `df_${'a'.repeat(48)}`;
const env = {
	API_KEY_BALANCES: {
		idFromName: vi.fn(),
		get: () => ({ fetch: async () => Response.json({ ok: true, exists: true, remaining: 9 }) }),
	},
} as Parameters<typeof worker.fetch>[1];
const ctx = { waitUntil: vi.fn() } as Parameters<typeof worker.fetch>[2];

describe('worker credential and document isolation', () => {
	const match = vi.fn(async (_request: Request) => undefined);
	const put = vi.fn(async () => undefined);
	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal('caches', { default: { match, put } });
		const result = { status: 'success', profile: null, diagnostics: [], output: '<p>Article</p>', lossy: false, rawMarkdown: false } as const;
		vi.mocked(convertToMarkdown).mockResolvedValue(result);
		vi.mocked(convertToHtml).mockResolvedValue(result);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('removes every service key before conversion, response formatting and cache lookup', async () => {
		const response = await worker.fetch(new Request(`https://reader.example/https://example.com/article?key=${apiKey}&q=hello&key=duplicate`), env, ctx);
		expect(response.status).toBe(200);
		expect(convertToMarkdown).toHaveBeenCalledWith('https://example.com/article?q=hello', undefined);
		expect(await response.text()).not.toContain(apiKey);
		const cacheRequest = match.mock.calls[0]?.[0] as Request | undefined;
		expect(cacheRequest?.url).toBe('https://example.com/article?q=hello');
	});

	it('preserves an encoded target query while appending source parameters', async () => {
		const target = encodeURIComponent('https://example.com/article?x=1');
		await worker.fetch(new Request(`https://localhost/${target}?y=2`), env, ctx);
		expect(convertToMarkdown).toHaveBeenCalledWith('https://example.com/article?x=1&y=2', undefined);
	});

	it('sandboxes converted HTML on the service origin', async () => {
		const response = await worker.fetch(new Request('https://localhost/html/example.com'), env, ctx);
		expect(response.headers.get('content-security-policy')).toContain("sandbox; default-src 'none'");
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('referrer-policy')).toBe('no-referrer');
	});

	it.each(['/api/keys', '/success?session=private-session', '/api/unknown'])(
		'disables shared caching for %s', async path => {
			const response = await worker.fetch(new Request(`https://localhost${path}`), env, ctx);
			expect(response.headers.get('cache-control')).toBe('no-store');
		},
	);

	it('does not expose credential-bearing upstream errors', async () => {
		vi.mocked(convertToMarkdown).mockRejectedValueOnce(new Error(`fetch https://source/?token=${apiKey}`));
		const response = await worker.fetch(new Request('https://localhost/example.com'), env, ctx);
		expect(response.status).toBe(502);
		expect(await response.text()).not.toContain(apiKey);
	});

	it('rejects oversized requests before parsing or conversion', async () => {
		const response = await worker.fetch(new Request('https://localhost/api/parse', {
			method: 'POST', body: 'small', headers: { 'Content-Length': String(6 * 1024 * 1024) },
		}), env, ctx);
		expect(response.status).toBe(413);
		expect(parseHtml).not.toHaveBeenCalled();
	});

	it('counts streamed bytes even when Content-Length is absent', async () => {
		const response = await worker.fetch(new Request('https://localhost/api/parse', {
			method: 'POST', body: 'x'.repeat(5 * 1024 * 1024 + 1),
		}), env, ctx);
		expect(response.status).toBe(413);
		expect(parseHtml).not.toHaveBeenCalled();
	});

	it('preserves valid JSON bodies for parsing', async () => {
		vi.mocked(parseHtml).mockResolvedValueOnce({ status: 'failure', error: { code: 'READ_FAILED', message: 'empty', issues: [] }, issues: [] });
		const response = await worker.fetch(new Request('https://localhost/api/parse', {
			method: 'POST', body: JSON.stringify({ html: '<p>Article</p>', url: 'https://example.com/' }),
		}), env, ctx);
		expect(response.status).toBe(200);
		expect(parseHtml).toHaveBeenCalledWith('<p>Article</p>', 'https://example.com/');
	});

	it('does not cache submitted playground documents', async () => {
		const response = await worker.fetch(new Request('https://localhost/playground', {
			method: 'POST', body: new URLSearchParams({ html: '<p>Private document</p>' }),
		}), env, ctx);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it.each(['https://user:password@example.com', '%invalid'])(
		'rejects unsafe or malformed target %s before conversion', async target => {
			const response = await worker.fetch(new Request(`https://localhost/${target}`), env, ctx);
			expect(response.status).toBe(400);
			expect(convertToMarkdown).not.toHaveBeenCalled();
		},
	);
});
