import { expect, test, vi } from 'vitest';
import { MAX_RESPONSE_BYTES, readResponseBytes, readResponseJson } from '../../src/utils/response';

test.each([undefined, '1'])('limits streamed bytes with content-length %s and releases the reader', async length => {
	const cancel = vi.fn();
	let pulls = 0;
	const response = new Response(new ReadableStream<Uint8Array>({
		pull(controller) { pulls++; controller.enqueue(new Uint8Array(1024 * 1024)); },
		cancel,
	}), { headers: length ? { 'content-length': length } : {} });
	await expect(readResponseBytes(response)).rejects.toThrow('too large');
	expect(cancel).toHaveBeenCalledOnce();
	expect(response.body?.locked).toBe(false);
	expect(pulls).toBeLessThanOrEqual(8);
});

test('rejects a declared oversized body before consuming it', async () => {
	const cancel = vi.fn();
	const response = new Response(new ReadableStream({ cancel }), { headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) } });
	await expect(readResponseBytes(response)).rejects.toThrow('too large');
	expect(cancel).toHaveBeenCalledOnce();
});

test('preserves a read error and releases its lock', async () => {
	const response = new Response(new ReadableStream({ start(controller) { controller.error(new Error('connection lost')); } }));
	await expect(readResponseBytes(response)).rejects.toThrow('connection lost');
	expect(response.body?.locked).toBe(false);
});

test('reads bounded UTF-8 JSON without changing the data', async () => {
	await expect(readResponseJson(new Response(JSON.stringify({ title: '中文' })))).resolves.toEqual({ title: '中文' });
});
