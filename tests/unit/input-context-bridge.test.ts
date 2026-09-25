import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { read as browserRead } from '../../src/browser';
import { read as nodeRead } from '../../src/node';

const HTML = '<html><head><title>Bridge</title></head><body><article><h1>Bridge title</h1><p>This article contains enough stable text for the compatibility bridge to select the article body without changing the existing extraction behavior.</p><p>The second paragraph makes the output deterministic across browser and node entry points.</p></article></body></html>';

	describe('RFC-6201 canonical input context contract', () => {
	test('uses the explicit URL in the Profile metadata', async () => {
		const result = await browserRead(parseDocument(HTML, 'https://document.example/article'), {
			url: 'https://explicit.example/article',
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const claim = (key: string) => result.profile.metadata.claims.find(item => item.key === key)?.value;
		expect(claim('title')).toBe('Bridge');
		expect(claim('site')).toBe('explicit.example');
		expect(JSON.stringify(result.profile.content)).toContain('second paragraph');
	});

	test('keeps browser and node adapters equivalent for the same input URL', async () => {
		const browserResult = await browserRead(parseDocument(HTML, 'https://shared.example/article'), {
			url: 'https://shared.example/article',
		});
		const nodeResult = await nodeRead(HTML, { url: 'https://shared.example/article' });

		expect(nodeResult.status).toBe('success');
		expect(browserResult.status).toBe('success');
		if (nodeResult.status !== 'success' || browserResult.status !== 'success') return;
		expect(nodeResult.profile).toEqual(browserResult.profile);
	});

	test('preserves a document URL when no explicit URL is supplied', async () => {
		const result = await browserRead(parseDocument(HTML, 'https://document.example/article'));
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.metadata.claims.find(item => item.key === 'site')?.value).toBe('document.example');
	});

	test('returns a structured failure for invalid document URLs before extraction', async () => {
		const result = await nodeRead(HTML, { url: 'not a url' });
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues).toEqual(expect.arrayContaining([
			expect.objectContaining({ code: 'source-wrong-type', path: '/input' }),
		]));
	});
});
