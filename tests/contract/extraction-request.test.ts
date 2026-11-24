import { describe, expect, test } from 'vitest';
import {
	isValidExtractionRequestShape,
	type ExtractionRequest
} from '../../src/application/contracts/extraction';

// Fake environment-injected document: proves the contract is DOM-free.
const fakeDoc = { nodeType: 9, name: 'fake-document' } as const;

const request: ExtractionRequest<typeof fakeDoc> = {
	document: fakeDoc,
	url: 'https://example.com/page',
	options: { removeImages: false }
};

describe('RFC-2401 Story A ExtractionRequest contract', () => {
	test('request carries document, url, options, and optional signal', () => {
		expect(request.document).toBe(fakeDoc);
		expect(request.url).toBe('https://example.com/page');
		expect(request.options.removeImages).toBe(false);
		const withSignal: ExtractionRequest = {
			...request,
			signal: new AbortController().signal
		};
		expect(withSignal.signal?.aborted).toBe(false);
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
