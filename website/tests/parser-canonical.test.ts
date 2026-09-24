import { describe, expect, it, vi } from 'vitest';
import { createParser, isParseResult } from '../src/client/parser';

const SUCCESS = {
	status: 'success',
	profile: { metadata: { claims: [{ key: 'title', value: 'Hi', source: 'test' }] }, content: { kind: 'document', id: 'n1', children: [] } },
	diagnostics: [],
};

const FAILURE = {
	status: 'failure',
	error: { code: 'READ_FAILED', message: 'the document could not be read' },
	issues: [{ code: 'test-issue' }],
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
	return new Response(JSON.stringify(body), { ok, status, headers: { 'Content-Type': 'application/json' } });
}

describe('parser canonical contract (RFC-6201 Story D)', () => {
	it('isParseResult accepts the canonical success shape only', () => {
		expect(isParseResult(SUCCESS)).toBe(true);
		expect(isParseResult({ ...SUCCESS, extra: 1 })).toBe(false);
		expect(isParseResult({ ...SUCCESS, content: '<p>legacy</p>' })).toBe(false);
	});

	it('isParseResult accepts the canonical failure shape only', () => {
		expect(isParseResult(FAILURE)).toBe(true);
		expect(isParseResult({ ...FAILURE, content: '<p>legacy</p>' })).toBe(false);
	});

	it('isParseResult rejects legacy and malformed responses fail-closed', () => {
		// Legacy response: flat content fields, no status discriminator
		expect(isParseResult({ content: '<p>hi</p>', contentHtml: '<p>hi</p>', wordCount: 2 })).toBe(false);
		expect(isParseResult(null)).toBe(false);
		expect(isParseResult({})).toBe(false);
		expect(isParseResult({ status: 'success', profile: 'not-a-record', diagnostics: [] })).toBe(false);
		expect(isParseResult({ status: 'success', profile: {}, diagnostics: 'no' })).toBe(false);
		expect(isParseResult({ status: 'failure', error: { code: 1, message: 'x' }, issues: [] })).toBe(false);
		expect(isParseResult({ status: 'failure', error: { code: 'E', message: 'm' }, issues: [null] })).toBe(false);
		expect(isParseResult({ status: 'pending' })).toBe(false);
	});

	it('delivers canonical success results and the success state', async () => {
		const onResult = vi.fn();
		const onState = vi.fn();
		const request = vi.fn().mockResolvedValue(jsonResponse(SUCCESS));
		await createParser({ onResult, onState }, request as unknown as typeof fetch).parse('<p>hello</p>');
		expect(onResult).toHaveBeenCalledTimes(1);
		expect(onResult.mock.calls[0]![0]).toEqual(SUCCESS);
		expect(onState).toHaveBeenLastCalledWith('success');
	});

	it('surfaces canonical failure errors as user-readable error state', async () => {
		const onResult = vi.fn();
		const onState = vi.fn();
		const request = vi.fn().mockResolvedValue(jsonResponse(FAILURE));
		await createParser({ onResult, onState }, request as unknown as typeof fetch).parse('<p>hello</p>');
		expect(onResult).toHaveBeenLastCalledWith(null);
		expect(onState).toHaveBeenLastCalledWith('error', 'the document could not be read');
	});

	it('rejects non-canonical server responses with a readable message', async () => {
		const onResult = vi.fn();
		const onState = vi.fn();
		const request = vi.fn().mockResolvedValue(jsonResponse({ content: 'legacy' }));
		await createParser({ onResult, onState }, request as unknown as typeof fetch).parse('<p>hello</p>');
		expect(onResult).toHaveBeenLastCalledWith(null);
		expect(onState).toHaveBeenLastCalledWith('error', 'The server returned an invalid result.');
	});

	it('keeps HTTP errors readable', async () => {
		const onState = vi.fn();
		const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Missing "html" field.' }), {
			ok: false, status: 400, headers: { 'Content-Type': 'application/json' },
		}));
		await createParser({ onResult: () => {}, onState }, request as unknown as typeof fetch).parse('<p>x</p>');
		expect(onState).toHaveBeenLastCalledWith('error', 'Missing "html" field.');
	});

	it('ignores responses superseded by a newer revision (cancel)', async () => {
		const onResult = vi.fn();
		const onState = vi.fn();
		let resolveFirst!: (response: Response) => void;
		const request = vi.fn()
			.mockReturnValueOnce(new Promise<Response>(resolve => { resolveFirst = resolve; }))
			.mockResolvedValueOnce(jsonResponse(SUCCESS));
		const parser = createParser({ onResult, onState }, request as unknown as typeof fetch);
		void parser.parse('<p>first</p>');
		void parser.parse('<p>second</p>');
		resolveFirst(jsonResponse({ ...SUCCESS, stale: true }));
		await new Promise(resolve => setImmediate(resolve));
		await new Promise(resolve => setImmediate(resolve));
		// The stale first response must never be delivered.
		const delivered = onResult.mock.calls.map(call => call[0]);
		expect(delivered.some((value: unknown) => typeof value === 'object' && value !== null && 'stale' in (value as object))).toBe(false);
	});

	it('clears state for empty input', async () => {
		const onResult = vi.fn();
		const onState = vi.fn();
		const request = vi.fn();
		const parser = createParser({ onResult, onState }, request as unknown as typeof fetch);
		await parser.parse('   ');
		expect(request).not.toHaveBeenCalled();
		expect(onResult).toHaveBeenLastCalledWith(null);
		expect(onState).toHaveBeenLastCalledWith('idle');
	});
});
