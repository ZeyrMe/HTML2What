import { describe, expect, test } from 'vitest';
import { buildCanonicalFallback } from '../../src/stages/canonical-fallback';
import { serializeFallbackBody } from '../../src/stages/normalize/fallback-body';
import { countHtmlWords } from '../../src/utils';
import { parseDocument } from '../helpers';

const metadata = {
	title: 'Title',
	description: 'Description',
	author: 'Author',
	published: '2026-01-01',
	site: 'example.com',
	language: 'en',
	image: 'https://example.com/cover.png',
};

function baseInput(overrides: Record<string, unknown> = {}) {
	return {
		doc: parseDocument(
			'<html><body><p>one two three</p><script>alert(1)</script></body></html>'
		),
		effectiveUrl: 'https://example.com/page.html',
		metadata,
		startTime: Date.now(),
		...overrides,
	};
}

describe('RFC-6201 — buildCanonicalFallback contract', () => {
	test('contentHtml is the sanitized fallback body serialization', () => {
		const input = baseInput();
		const result = buildCanonicalFallback(input);
		expect(result.contentHtml).toBe(
			serializeFallbackBody(input.doc, input.effectiveUrl)
		);
		expect(result.contentHtml).toContain('one two three');
		expect(result.contentHtml).not.toContain('script');
	});

	test('metadata fields come from the supplied canonical stage metadata', () => {
		const result = buildCanonicalFallback(baseInput());
		expect(result.metadata).toEqual({
			title: 'Title',
			description: 'Description',
			author: 'Author',
			published: '2026-01-01',
			site: 'example.com',
			language: 'en',
			image: 'https://example.com/cover.png',
		});
	});

	test('observability shape: wordCount counts the fallback content, parseMs is elapsed time', () => {
		const startTime = Date.now() - 50;
		const before = Date.now();
		const result = buildCanonicalFallback(baseInput({ startTime }));
		expect(result.observability.wordCount).toBe(
			countHtmlWords(result.contentHtml)
		);
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(before - startTime);
		expect(result.observability.parseMs).toBeLessThanOrEqual(Date.now() - startTime);
		expect(Object.keys(result.observability).sort()).toEqual(['parseMs', 'wordCount']);
	});

	test('no extractorStage → result unchanged (no extractorType/variables)', () => {
		const result = buildCanonicalFallback(baseInput());
		expect(result.extractorType).toBeUndefined();
		expect(result.variables).toBeUndefined();
	});

	test('extractorStage is merged with the standard canonical semantics', () => {
		const result = buildCanonicalFallback(
			baseInput({
				extractorStage: {
					variables: {
						title: 'Extractor Title',
						author: '',
						transcript: 'hi',
					},
					extractorType: 'custom',
				},
			})
		);
		expect(result.extractorType).toBe('custom');
		// truthy override wins; empty retains incumbent; custom keys kept
		expect(result.metadata.title).toBe('Extractor Title');
		expect(result.metadata.author).toBe('Author');
		expect(result.metadata.language).toBe('en');
		expect(result.variables).toEqual({ transcript: 'hi' });
		// observability preserved through the merge
		expect(result.observability.wordCount).toBe(
			countHtmlWords(result.contentHtml)
		);
	});

	test('the live working document is not mutated', () => {
		const input = baseInput();
		const before = input.doc.body!.innerHTML;
		buildCanonicalFallback(input);
		buildCanonicalFallback(
			baseInput({
				doc: input.doc,
				extractorStage: { variables: { title: 'T' }, extractorType: 'x' },
			})
		);
		expect(input.doc.body!.innerHTML).toBe(before);
		expect(input.doc.querySelector('script')).not.toBeNull();
	});
});
