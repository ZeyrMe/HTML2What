import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { DEFAULT_UA, fetchPage } from '../src/fetch';

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

test('malformed proxy credentials reject without leaving a timeout', async () => {
	vi.useFakeTimers();
	vi.stubEnv('HTTPS_PROXY', 'http://%GG:password@127.0.0.1:1');
	vi.stubEnv('NO_PROXY', ''); vi.stubEnv('no_proxy', '');
	await expect(fetchPage('https://example.test', DEFAULT_UA)).rejects.toThrow();
	expect(vi.getTimerCount()).toBe(0);
});

test('releases proxy sockets on success, truncated response and failed TLS tunnel', async () => {
	const sockets = new Set<Socket>();
	const server = createServer((request, response) => {
		if (request.url?.includes('/truncated')) {
			response.writeHead(200, { 'content-type': 'text/html', 'content-length': '1000' });
			response.write('partial');
			setImmediate(() => response.destroy());
		} else {
			response.setHeader('content-type', 'text/html');
			response.end('<html><body>proxy</body></html>');
		}
	});
	server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
	server.on('connect', (_request, socket) => {
		socket.resume();
		socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
		socket.end();
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('missing proxy address');
	const proxy = `http://127.0.0.1:${address.port}`;
	vi.stubEnv('HTTP_PROXY', proxy); vi.stubEnv('HTTPS_PROXY', proxy);
	vi.stubEnv('NO_PROXY', ''); vi.stubEnv('no_proxy', '');
	try {
		await expect(fetchPage('http://example.test/success', DEFAULT_UA)).resolves.toContain('proxy');
		await expect(fetchPage('http://example.test/truncated', DEFAULT_UA)).rejects.toThrow();
		await expect(fetchPage('https://example.test/tunnel', DEFAULT_UA)).rejects.toThrow();
		await vi.waitFor(() => expect(sockets.size).toBe(0), { timeout: 1000 });
	} finally {
		for (const socket of sockets) socket.destroy();
		await new Promise<void>(resolve => server.close(() => resolve()));
	}
});
