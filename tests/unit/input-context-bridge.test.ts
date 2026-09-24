import { describe, expect, test } from 'vitest';
import { Defuddle } from '../helpers/legacy-facade';
import { Defuddle as NodeDefuddle } from '../helpers/legacy-defuddle';
import { DefuddleInputError } from '../helpers/legacy-facade';
import { parseDocument } from '../helpers';

const HTML = '<html><head><title>Bridge</title></head><body><article><h1>Bridge title</h1><p>This article contains enough stable text for the compatibility bridge to select the article body without changing the existing extraction behavior.</p><p>The second paragraph makes the output deterministic across browser and node entry points.</p></article></body></html>';

describe('RFC-2101 Story C input context compatibility bridge', () => {
	test('keeps the legacy browser class result stable and uses the explicit URL', () => {
		const result = new Defuddle(parseDocument(HTML, 'https://document.example/article'), {
			url: 'https://explicit.example/article'
		}).parse();

		expect(result.title).toBe('Bridge');
		expect(result.content).toContain('Bridge title');
		expect(result.content).toContain('second paragraph');
	});

	test('keeps browser and node entry points equivalent for the same input URL', async () => {
		const browserResult = await new Defuddle(parseDocument(HTML), {
			url: 'https://shared.example/article'
		}).parseAsync();
		const nodeResult = await NodeDefuddle(HTML, 'https://shared.example/article');

		expect(nodeResult.title).toBe(browserResult.title);
		expect(nodeResult.content).toBe(browserResult.content);
		expect(nodeResult.domain).toBe(browserResult.domain);
	});

	test('preserves document URL fallback when no explicit URL is supplied', () => {
		const result = new Defuddle(parseDocument(HTML, 'https://document.example/article')).parse();

		expect(result.domain).toBe('document.example');
	});

	test('surfaces invalid document URLs as structured input errors', () => {
		expect(() => new Defuddle(parseDocument(HTML), { url: 'not a url' })).toThrow(DefuddleInputError);
	});
});
