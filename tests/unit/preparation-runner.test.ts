import { describe, expect, test } from 'vitest';
import { prepareDocument, type PreparationPass } from '../../src/core/input/prepare/runner';
import { parseDocument } from '../helpers';

const HTML = `<!doctype html>
<html>
<head>
  <base href="https://example.com/articles/">
  <title>Original title</title>
  <meta name="description" content="Original description">
  <meta property="og:type" content="article">
  <link rel="canonical" href="https://example.com/articles/original">
  <script type="application/ld+json">{"@type":"Article","headline":"Original headline"}</script>
</head>
<body><article><p>Stable body content.</p></article></body>
</html>`;

describe('RFC-2103 Story A preparation runner', () => {
	test('runs passes in fixed order and preserves idempotent declarations', () => {
		const events: string[] = [];
		const passes: PreparationPass[] = [
			{
				id: 'metadata',
				order: 20,
				idempotent: true,
				run: () => events.push('metadata')
			},
			{
				id: 'base-url',
				order: 10,
				idempotent: true,
				run: () => events.push('base-url')
			}
		];

		const prepared = prepareDocument(parseDocument(HTML), { passes });

		expect(events).toEqual(['base-url', 'metadata']);
		expect(passes.every(pass => pass.idempotent)).toBe(true);
		expect(prepared.diagnostics).toEqual([]);
	});

	test('isolates pass failures as diagnostics and continues', () => {
		const events: string[] = [];
		const prepared = prepareDocument(parseDocument(HTML), {
			passes: [
				{
					id: 'broken-pass',
					order: 10,
					idempotent: true,
					run: () => {
						throw new Error('broken preparation');
					}
				},
				{
					id: 'after-failure',
					order: 20,
					idempotent: true,
					run: () => events.push('continued')
				}
			]
		});

		expect(events).toEqual(['continued']);
		expect(prepared.diagnostics).toEqual([
			expect.objectContaining({ code: 'preparation-pass-failed', passId: 'broken-pass' })
		]);
	});

	test('snapshots metadata, JSON-LD, and base URL before later DOM changes', () => {
		const doc = parseDocument(HTML, 'https://example.com/source');
		const prepared = prepareDocument(doc);

		doc.title = 'Mutated title';
		doc.querySelector('meta[name="description"]')?.setAttribute('content', 'Mutated description');
		doc.querySelector('script[type="application/ld+json"]')?.remove();
		doc.querySelector('base')?.setAttribute('href', 'https://mutated.example/');

		expect(prepared.metadata.title).toBe('Original title');
		expect(prepared.metadata.baseUrl).toBe('https://example.com/articles/');
		expect(prepared.metadata.metaTags).toEqual(expect.arrayContaining([
		{ name: 'description', content: 'Original description' },
		{ property: 'og:type', content: 'article' }
	]));
		expect(prepared.metadata.jsonLd).toEqual([{ '@type': 'Article', headline: 'Original headline' }]);
	});
});
