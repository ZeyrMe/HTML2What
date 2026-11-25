import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import {
	buildCanonicalExtractorOutput,
	type CanonicalExtractorOutputInput,
} from '../../src/stages/canonical-extractor-output';
import { parseDocument } from '../helpers';

const modulePath = join(__dirname, '../../src/stages/canonical-extractor-output.ts');

const METADATA = {
	title: 'Incumbent Title',
	description: 'Incumbent description',
	author: 'Incumbent author',
	published: '2024-01-01',
	site: 'Incumbent site',
	language: 'en',
	image: 'https://example.test/cover.jpg',
};

function buildInput(overrides: Partial<CanonicalExtractorOutputInput> = {}): CanonicalExtractorOutputInput {
	return {
		doc: parseDocument('<html><body></body></html>', 'https://example.com/base'),
		contentHtml: '<p>hello world again</p>',
		variables: undefined,
		extractorId: 'test-extractor',
		metadata: METADATA,
		startTime: Date.now(),
		effectiveUrl: 'https://example.com/page',
		debug: false,
		...overrides,
	};
}

describe('RFC-6201 — buildCanonicalExtractorOutput shared extractor stage contract', () => {
	test('sanitizer is wired: unsafe markup is stripped and relative URLs resolved', () => {
		const out = buildCanonicalExtractorOutput(buildInput({
			contentHtml: '<div onclick="alert(1)"><a href="/x">link</a><script>evil()</script></div>',
		}));
		expect(out.contentHtml).toContain('href="https://example.com/x"');
		expect(out.contentHtml).not.toContain('script');
		expect(out.contentHtml).not.toContain('onclick');
	});

	test('truthy extractor variables override incumbent metadata; empty strings fall back', () => {
		const out = buildCanonicalExtractorOutput(buildInput({
			variables: {
				title: 'Extractor Title',
				description: '',
				author: 'Extractor Author',
				image: 'https://example.test/extractor-cover.jpg',
			},
		}));
		expect(out.metadata.title).toBe('Extractor Title');
		expect(out.metadata.description).toBe(METADATA.description);
		expect(out.metadata.author).toBe('Extractor Author');
		expect(out.metadata.image).toBe('https://example.test/extractor-cover.jpg');
		expect(out.metadata.published).toBe(METADATA.published);
		expect(out.metadata.site).toBe(METADATA.site);
		expect(out.metadata.language).toBe(METADATA.language);
	});

	test('no variables: incumbent metadata is preserved verbatim', () => {
		const out = buildCanonicalExtractorOutput(buildInput());
		expect(out.metadata).toEqual(METADATA);
	});

	test('custom variables are kept; the key is omitted without custom entries', () => {
		const withCustom = buildCanonicalExtractorOutput(buildInput({
			variables: { title: 'T', subtitle: 'Custom', duration: '42' },
		}));
		expect(withCustom.variables).toEqual({ subtitle: 'Custom', duration: '42' });

		const standardOnly = buildCanonicalExtractorOutput(buildInput({
			variables: { title: 'T', description: 'D' },
		}));
		expect(standardOnly.variables).toBeUndefined();
		expect('variables' in standardOnly).toBe(false);

		const none = buildCanonicalExtractorOutput(buildInput());
		expect('variables' in none).toBe(false);
	});

	test('extractorType is the extractor id', () => {
		const out = buildCanonicalExtractorOutput(buildInput({ extractorId: 'my-site' }));
		expect(out.extractorType).toBe('my-site');
	});

	test('wordCount counts the sanitized content; parseMs is rounded elapsed time', () => {
		const startTime = Date.now() - 10.4;
		const out = buildCanonicalExtractorOutput(buildInput({
			contentHtml: '<p>one two three four five</p>',
			startTime,
		}));
		expect(out.observability.wordCount).toBe(5);
		expect(out.observability.parseMs).toBeGreaterThanOrEqual(10);
		expect(Number.isInteger(out.observability.parseMs)).toBe(true);
	});

	test('canonical shape: exactly contentHtml, metadata, extractorType, observability (+variables)', () => {
		const out = buildCanonicalExtractorOutput(buildInput({
			variables: { custom: 'v' },
		}));
		expect(Object.keys(out).sort()).toEqual(
			['contentHtml', 'extractorType', 'metadata', 'observability', 'variables'].sort()
		);
		expect(Object.keys(out.metadata).sort()).toEqual(
			['author', 'description', 'image', 'language', 'published', 'site', 'title'].sort()
		);
		expect(Object.keys(out.observability).sort()).toEqual(['parseMs', 'wordCount'].sort());
	});

	test('fail-closed: module stays free of session/host/ports/legacy response types', () => {
		const source = readFileSync(modulePath, 'utf8');
		expect(source).not.toContain('ExtractionSession');
		expect(source).not.toContain('StageHost');
		expect(source).not.toContain('stages/ports');
		expect(source).not.toContain('DefuddleResponse');
	});
});
