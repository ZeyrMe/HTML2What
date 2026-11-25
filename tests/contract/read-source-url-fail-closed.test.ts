import { describe, expect, test } from 'vitest';
import { readDocument } from '../../src/api/read';
import { parseDocument } from '../helpers';

const html = '<!doctype html><html><head><title>Source contract</title></head><body><article><p>Stable article content for the source contract.</p></article></body></html>';

describe(`RFC-6201 Story B source URL contract (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('rejects a Document with no explicit URL and no valid document URL', async () => {
		const result = await readDocument(parseDocument(html));

		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues).toEqual(expect.arrayContaining([
			expect.objectContaining({ code: 'source-wrong-type', path: '/input' }),
		]));
	});

	test('accepts an explicit absolute URL when the Document has no URL identity', async () => {
		const result = await readDocument(parseDocument(html), { url: 'https://example.com/explicit' });

		expect(result.status).toBe('success');
	});

	test('accepts a valid absolute URL owned by the Document', async () => {
		const result = await readDocument(parseDocument(html, 'https://example.com/document'), undefined);

		expect(result.status).toBe('success');
	});

	test.each([200, 256, 1024])('accepts a valid URL with a long path (%s characters) through provenance revalidation', async length => {
		const url = `https://example.com/${'a'.repeat(length)}?keep=value`;
		const result = await readDocument(parseDocument(html, url), { url });
		expect(result.status).toBe('success');
	});
});
