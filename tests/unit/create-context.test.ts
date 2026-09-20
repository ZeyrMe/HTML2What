import { describe, expect, test } from 'vitest';
import { createProcessingContext } from '../../src/core/input/create-context';

describe('RFC-2101 Story B processing context factory', () => {
	test('resolves effective URL by explicit, document, then fallback priority', () => {
		const explicit = createProcessingContext(
			{
				document: { URL: 'https://document.example/article' },
				url: 'https://explicit.example/article'
			},
			{ fallbackUrl: 'https://fallback.example/article' }
		);
		const document = createProcessingContext(
			{ document: { URL: 'https://document.example/article' } },
			{ fallbackUrl: 'https://fallback.example/article' }
		);
		const fallback = createProcessingContext(
			{ html: '<p>content</p>' },
			{ fallbackUrl: 'https://fallback.example/article' }
		);

		expect(explicit.ok && explicit.context.source).toEqual({
			url: 'https://explicit.example/article',
			urlSource: 'explicit'
		});
		expect(document.ok && document.context.source).toEqual({
			url: 'https://document.example/article',
			urlSource: 'document'
		});
		expect(fallback.ok && fallback.context.source).toEqual({
			url: 'https://fallback.example/article',
			urlSource: 'fallback'
		});
	});

	test('uses a stable none source when no URL is available', () => {
		const result = createProcessingContext({ html: '<p>content</p>' });

		expect(result.ok && result.context.source).toEqual({
			url: undefined,
			urlSource: 'none'
		});
	});

	test('copies and freezes input and merged options', () => {
		const input = { html: '<p>content</p>' };
		const options = { fallbackUrl: 'https://fallback.example/article' };
		const result = createProcessingContext(input, options);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.context.input).not.toBe(input);
		expect(result.context.options).not.toBe(options);
		expect(Object.isFrozen(result.context.input)).toBe(true);
		expect(Object.isFrozen(result.context.options)).toBe(true);
	});

	test('isolates diagnostics and timings for every call', () => {
		const first = createProcessingContext({ html: '<p>first</p>' });
		const second = createProcessingContext({ html: '<p>second</p>' });

		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;
		first.context.diagnostics.push({ code: 'test-diagnostic', message: 'first only' });
		first.context.timings.push({ stage: 'input', durationMs: 1 });
		expect(second.context.diagnostics).toEqual([]);
		expect(second.context.timings).toEqual([]);
	});

	test('returns structured errors for invalid input and fallback URL', () => {
		const missing = createProcessingContext({});
		const invalidDocumentUrl = createProcessingContext({
			document: { URL: 'not a url' }
		});
		const invalidFallback = createProcessingContext(
			{ html: '<p>content</p>' },
			{ fallbackUrl: 'not a url' }
		);

		expect(missing).toMatchObject({ ok: false, error: { code: 'missing-content' } });
		expect(invalidDocumentUrl).toMatchObject({ ok: false, error: { code: 'invalid-url' } });
		expect(invalidFallback).toMatchObject({ ok: false, error: { code: 'invalid-url' } });
	});
});
