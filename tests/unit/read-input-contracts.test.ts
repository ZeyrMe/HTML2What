import { describe, expect, test } from 'vitest';
import {
	createReadInput,
	DEFAULT_READ_OPTIONS,
	getInputErrorCode,
	getInputUrlSource,
	validateReadInput,
	type InputErrorCode,
	type ReadInput,
	type UrlSource
} from '../../src/core/input/contracts';

describe('RFC-2101 Story A read input contracts', () => {
	test('accepts document and html as independent input variants', () => {
		const documentInput = createReadInput({ document: { URL: 'https://example.com/article' } });
		const htmlInput = createReadInput({ html: '<p>content</p>' });

		expect(validateReadInput(documentInput)).toEqual({ ok: true });
		expect(validateReadInput(htmlInput)).toEqual({ ok: true });
		expect(Object.isFrozen(documentInput)).toBe(true);
		expect(Object.isFrozen(DEFAULT_READ_OPTIONS)).toBe(true);
	});

	test('rejects missing and empty content with stable error codes', () => {
		const cases: Array<[ReadInput, InputErrorCode]> = [
			[{}, 'missing-content'],
			[{ html: '' }, 'empty-html'],
			[{ html: '   ' }, 'empty-html']
		];

		for (const [input, code] of cases) {
			const result = validateReadInput(input);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(getInputErrorCode(result.error)).toBe(code);
		}
	});

	test('rejects malformed URL values without throwing', () => {
		const result = validateReadInput({ html: '<p>x</p>', url: 'not a url' });

		expect(result.ok).toBe(false);
		if (!result.ok) expect(getInputErrorCode(result.error)).toBe('invalid-url');
	});

	test('exposes URL source values as a closed set', () => {
		const sources: UrlSource[] = ['explicit', 'document', 'fallback', 'none'];
		expect(sources.map(getInputUrlSource)).toEqual(sources);
	});
});
