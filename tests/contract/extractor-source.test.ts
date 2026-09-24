import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createDomSourceDocument } from '../../src/sources/dom-adapter';
import {
	createExtractorSourceDocument,
	EXTRACTOR_SOURCE_ADAPTER_ID
} from '../../src/sources/extractor-adapter';
import type {
	SourceExtractorOptions,
	SourceExtractorOutput,
} from '../../src/sources/contracts';
import { parseDocument } from '../helpers';

function parseHtml(html: string): unknown {
	return parseDocument(`<!doctype html><html><body>${html}</body></html>`, 'https://extractor.example/parsed');
}

describe.each(['linkedom', 'jsdom'])('RFC-4101 Story C legacy extractor source adapter (%s)', () => {
	test('source runtime consumes a structural output contract, not the legacy result module', () => {
		const output: SourceExtractorOutput = {
			content: '<p>source</p>',
			contentHtml: '<p>source</p>',
			variables: { title: 'Source contract' },
		};
		const options: SourceExtractorOptions = { includeReplies: 'extractors', language: 'en' };
		expect(output.contentHtml).toContain('source');
		expect(options.includeReplies).toBe('extractors');
		const runtime = readFileSync(new URL('../../src/sources/extractor-runtime.ts', import.meta.url), 'utf8');
		const stage = readFileSync(new URL('../../src/sources/extractor-stage.ts', import.meta.url), 'utf8');
		expect(runtime).not.toContain("../types/extractors");
		expect(runtime).not.toContain("../extractors/_base");
		expect(stage).not.toContain("../types/extractors");
	});

	test('parses HTML into an owned SourceDocument and strips active content', () => {
		const result = createExtractorSourceDocument({
			extracted: {
				content: 'ignored legacy field',
				contentHtml: '<article><img src="safe" onerror="alert(1)"><script>alert(2)</script><p>safe</p></article>'
			},
			effectiveUrl: 'https://example.test/article',
			urlSource: 'explicit',
			extractorId: 'fixture-extractor',
			parseHtml
		});
		expect(result.ok).toBe(true);
		if (!result.ok || result.mode !== 'html') return;
		expect(result.value.source).toMatchObject({
			kind: 'extractor',
			effectiveUrl: 'https://example.test/article',
			urlSource: 'explicit',
			adapterId: EXTRACTOR_SOURCE_ADAPTER_ID
		});
		expect(result.value.completeness).toBe('unknown');
		const document = result.value.document as Document;
		expect(document.querySelector('script')).toBeNull();
		expect(document.querySelector('[onerror]')).toBeNull();
		expect(document.body.textContent).toContain('safe');
		expect(result.value.provenance.some(entry => entry.source === 'extractor')).toBe(true);
	});

	test('represents empty extractor HTML as partial source data with a reason', () => {
		const result = createExtractorSourceDocument({
			extracted: { content: '', contentHtml: '' },
			effectiveUrl: 'https://example.test/empty',
			urlSource: 'document',
			parseHtml
		});
		expect(result).toMatchObject({
			ok: true,
			mode: 'html',
			value: {
				completeness: 'partial',
				missingReasons: ['incomplete-data']
			}
		});
	});

	test('maps selector output to the same SourceDocument contract and does not parse ignored HTML', () => {
		const document = parseDocument('<!doctype html><html><body><article id="target">content</article></body></html>', 'https://example.test/page');
		let parseCalls = 0;
		const result = createExtractorSourceDocument({
			document,
			extracted: {
				content: '',
				contentHtml: '<script>must not be parsed</script>',
				contentSelector: '#target'
			},
			effectiveUrl: 'https://example.test/page',
			urlSource: 'document',
			parseHtml: () => {
				parseCalls += 1;
				return parseHtml('unexpected');
			}
		});
		expect(result.ok).toBe(true);
		if (!result.ok || result.mode !== 'selector') return;
		expect(result.contentSelector).toBe('#target');
		expect(result.value.document).toBe(document);
		expect(result.value.source.kind).toBe('extractor');
		expect(result.value.completeness).toBe('unknown');
		expect(result.value.provenance.at(-1)?.selector).toBe('#target');
		expect(parseCalls).toBe(0);
	});

	test('preserves selector precedence and rejects a missing selector document', () => {
		const result = createExtractorSourceDocument({
			extracted: { contentHtml: '<p>ignored</p>', contentSelector: '#target' },
			effectiveUrl: 'https://example.test/page',
			urlSource: 'explicit',
			parseHtml
		});
		expect(result).toMatchObject({ ok: false, error: { code: 'missing-required-field', field: 'document' } });
	});

	test('does not adopt a document already owned by the DOM source adapter', () => {
		const document = parseDocument('<html><body><article id="target" /></body></html>', 'https://example.test/page');
		const owned = createDomSourceDocument({
			document,
			effectiveUrl: 'https://example.test/page',
			urlSource: 'document'
		});
		expect(owned.ok).toBe(true);
		const result = createExtractorSourceDocument({
			document,
			extracted: { contentHtml: '', contentSelector: '#target' },
			effectiveUrl: 'https://example.test/page',
			urlSource: 'document',
			parseHtml
		});
		expect(result).toMatchObject({ ok: false, error: { code: 'shared-ownership' } });
	});

	test('returns structured errors for malformed inputs and parse ports', () => {
		const malformed: unknown[] = [
			null,
			{ extracted: { contentHtml: '<p>x</p>' }, effectiveUrl: 'bad', urlSource: 'explicit', parseHtml },
			{ extracted: { contentHtml: '<p>x</p>' }, effectiveUrl: 'https://example.test', urlSource: 'explicit', parseHtml: 1 },
			{ extracted: { contentHtml: 7 }, effectiveUrl: 'https://example.test', urlSource: 'explicit', parseHtml },
			{ extracted: { contentHtml: '<p>x</p>' }, effectiveUrl: 'https://example.test', urlSource: 'explicit', parseHtml, markdown: '# nope' }
		];
		for (const input of malformed) {
			expect(() => createExtractorSourceDocument(input)).not.toThrow();
			expect(createExtractorSourceDocument(input).ok).toBe(false);
		}

		const failedParse = createExtractorSourceDocument({
			extracted: { contentHtml: '<p>x</p>' },
			effectiveUrl: 'https://example.test',
			urlSource: 'explicit',
			parseHtml: () => {
				throw new Error('parse failed');
			}
		});
		expect(failedParse).toMatchObject({ ok: false, error: { code: 'wrong-type', field: 'parseHtml' } });
	});

	test('does not import Markdown/exporter/network or concrete DOM implementations', () => {
		const source = readFileSync(new URL('../../src/sources/extractor-adapter.ts', import.meta.url), 'utf8');
		expect(source).not.toMatch(/from\s+['"][^'"]*markdown/);
		expect(source).not.toMatch(/from\s+['"][^'"]*export/);
		expect(source).not.toMatch(/from\s+['"](?:linkedom|jsdom)['"]/);
		expect(source).not.toMatch(/\bfetch\s*\(/);
	});
});
