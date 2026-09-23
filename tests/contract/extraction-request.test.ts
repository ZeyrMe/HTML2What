import { describe, expect, test } from 'vitest';
import {
	isValidExtractionRequestShape,
	type ExtractionRequest,
	type ExtractionResult
} from '../../src/application/contracts/extraction';

// Fake environment-injected document: proves the contract is DOM-free.
const fakeDoc = { nodeType: 9, name: 'fake-document' } as const;

const request: ExtractionRequest<typeof fakeDoc> = {
	document: fakeDoc,
	url: 'https://example.com/page',
	options: { markdown: false }
};

describe('RFC-2401 Story A ExtractionRequest/ExtractionResult contracts', () => {
	test('request carries document, url, options, and optional signal', () => {
		expect(request.document).toBe(fakeDoc);
		expect(request.url).toBe('https://example.com/page');
		expect(request.options.markdown).toBe(false);
		const withSignal: ExtractionRequest = {
			...request,
			signal: new AbortController().signal
		};
		expect(withSignal.signal?.aborted).toBe(false);
	});

	test('result extends the public response shape with optional attempt summaries', () => {
		const result: ExtractionResult = {
			title: 't',
			description: '',
			domain: 'example.com',
			favicon: '',
			image: '',
			language: '',
			parseTime: 1,
			published: '',
			author: '',
			site: '',
			schemaOrgData: null,
			wordCount: 10,
			content: '<p>hi</p>'
		};
		expect(result.attempts).toBeUndefined();
		const withAttempts: ExtractionResult = {
			...result,
			attempts: [{ rule: 'index', override: {}, accepted: true, incumbentWordCount: 10, attemptWordCount: 20 }]
		};
		expect(withAttempts.attempts?.[0]?.rule).toBe('index');
	});

	test('shape guard accepts well-formed requests and rejects malformed ones', () => {
		expect(isValidExtractionRequestShape(request)).toBe(true);
		expect(isValidExtractionRequestShape(null)).toBe(false);
		expect(isValidExtractionRequestShape({ document: fakeDoc })).toBe(false);
		expect(isValidExtractionRequestShape({ document: null, options: {} })).toBe(false);
		expect(isValidExtractionRequestShape({ options: {} })).toBe(false);
		expect(isValidExtractionRequestShape({ document: fakeDoc, options: 'x' })).toBe(false);
	});
});
