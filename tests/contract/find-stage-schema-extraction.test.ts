import { describe, expect, test, vi, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { extractSchemaOrgData } from '../../src/stages/find/schema-org-data';
import { decodeHTMLEntities } from '../../src/utils/dom';
import { planSchemaOrgFallback } from '../../src/stages/find/schema-fallback';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 find-stage schema.org extraction & fallback-plan contract.
 *
 * `extractSchemaOrgData` (JSON-LD DOM extraction) and `planSchemaOrgFallback`
 * (the pure decision half of the session's schema.org fallback) moved from
 * the extraction session into `src/stages/find/`. These tests lock the
 * migrated contracts:
 *
 * - JSON-LD parsing, comment/CDATA stripping, @graph flattening, injected
 *   entity decoding, and parse-error skip semantics are unchanged;
 * - the fallback plan returns the schema-matched element's selector when the
 *   phrase matches and `schema-text` otherwise;
 * - the session routes through the new modules (source-level lock).
 */

const SCHEMA_URL = 'https://example.com/schema-extraction';

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 find-stage schema.org data extraction', () => {
	const identityDecode = (text: string) => text;

	test('collects ld+json scripts and flattens top-level @graph arrays', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">{ "@type": "Article", "articleBody": "one" }</script>
			<script type="application/ld+json">{ "@graph": [ { "@type": "Person" }, { "text": "graph" } ] }</script>
			<script type="application/ld+json">{ "@type": "WebPage", "name": "no text" }</script>
		</head><body><p>x</p></body></html>`, SCHEMA_URL);
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual([
			{ '@type': 'Article', articleBody: 'one' },
			{ '@type': 'Person' },
			{ text: 'graph' },
			{ '@type': 'WebPage', name: 'no text' }
		]);
	});

	test('strips comments and CDATA wrappers before parsing', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">// line comment
				/* block comment */{ "text": "cleaned" }</script>
			<script type="application/ld+json"><![CDATA[{ "text": "cdata" }]]></script>
		</head><body></body></html>`, SCHEMA_URL);
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual([{ text: 'cleaned' }, { text: 'cdata' }]);
	});

	test('decodes every string value at any depth through the injected port', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">{ "name": "a&amp;b", "nested": { "list": ["c&lt;d", 42, null] } }</script>
		</head><body></body></html>`, SCHEMA_URL);
		const calls: string[] = [];
		const data = extractSchemaOrgData({
			doc,
			decodeHtmlEntities: (text) => {
				calls.push(text);
				return `decoded(${text})`;
			}
		});
		expect(data).toEqual([
			{ name: 'decoded(a&amp;b)', nested: { list: ['decoded(c&lt;d)', 42, null] } }
		]);
		expect(calls).toEqual(['a&amp;b', 'c&lt;d']);
	});

	test('skips malformed scripts with an error log and keeps later scripts', () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">{ invalid json !!</script>
			<script type="application/ld+json">{ "text": "still parsed" }</script>
		</head><body></body></html>`, SCHEMA_URL);
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual([{ text: 'still parsed' }]);
		expect(errorSpy).toHaveBeenCalledTimes(1);
		const firstCall = errorSpy.mock.calls[0];
		expect(firstCall?.[0]).toBe('Defuddle: Error parsing schema.org data:');
		// Debug off: the offending JSON content is not logged.
		expect(firstCall?.[1]).toBeInstanceOf(Error);
	});

	test('debug=true additionally logs the problematic JSON content', () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">{ broken</script>
		</head><body></body></html>`, SCHEMA_URL);
		const data = extractSchemaOrgData({
			doc,
			decodeHtmlEntities: identityDecode,
			debug: true
		});
		expect(data).toEqual([]);
		expect(errorSpy).toHaveBeenCalledTimes(2);
		expect(errorSpy.mock.calls[1]).toEqual([
			'Defuddle: Problematic JSON content:',
			'{ broken'
		]);	});

	test('returns an empty array when there are no ld+json scripts', () => {
		const doc = parseDocument('<!doctype html><html><body><p>plain</p></body></html>', SCHEMA_URL);
		expect(extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode })).toEqual([]);
	});

	test('uses the document-own decode port end-to-end (session parity)', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<script type="application/ld+json">{ "author": "Jane &amp; John" }</script>
		</head><body></body></html>`, SCHEMA_URL);
		const data = extractSchemaOrgData({
			doc,
			decodeHtmlEntities: (text) => decodeHTMLEntities(doc, text)
		});
		// Session parity: the injected port is exactly the shared
		// `decodeHTMLEntities` bound to the working document, whatever the DOM
		// implementation decodes for the entity.
		expect(data).toEqual([{ author: decodeHTMLEntities(doc, 'Jane &amp; John') }]);
	});
});

describe('RFC-6201 find-stage schema.org fallback plan', () => {
	const body = 'Schema anchored opening paragraph that the article body repeats. ';

	function documentWithArticle(): Document {
		return parseDocument(`<!doctype html><html><body>
			<article><p>${body.repeat(6)}</p><p>Second paragraph text follows the anchored opening.</p></article>
		</body></html>`, SCHEMA_URL);
	}

	test('returns the schema-matched element selector when the phrase matches', () => {
		const doc = documentWithArticle();
		const schemaText = `${body.repeat(6)}\n\nSecond paragraph text follows the anchored opening.`;
		const plan = planSchemaOrgFallback(doc, schemaText);
		expect(plan.kind).toBe('content-selector');
		if (plan.kind !== 'content-selector') return;
		// The derived selector must resolve back to the matched element.
		const resolved = doc.querySelectorAll(plan.selector);
		expect(resolved.length).toBeGreaterThan(0);
		expect(resolved[0]?.tagName.toLowerCase()).toBe('p');
	});

	test('falls back to schema text when no element matches the phrase', () => {
		const doc = parseDocument('<!doctype html><html><body><p>unrelated</p></body></html>', SCHEMA_URL);
		expect(planSchemaOrgFallback(doc, 'Completely absent schema text content here.')).toEqual({
			kind: 'schema-text'
		});
	});

	test('fails closed on empty / whitespace-only schema text', () => {
		const doc = documentWithArticle();
		expect(planSchemaOrgFallback(doc, '')).toEqual({ kind: 'schema-text' });
		expect(planSchemaOrgFallback(doc, '   \n\n  ')).toEqual({ kind: 'schema-text' });
	});
});

describe('RFC-6201 schema extraction wiring locks', () => {
	test('session routes through the extracted strategies (source lock)', () => {
		const session = src('../../src/application/extraction-session.ts');
		expect(session).toContain('extractSchemaOrgData({');
		expect(session).toContain("decodeHtmlEntities: (text) => decodeHTMLEntities(this.doc, text)");
		// RFC-6201 Story B: the fallback sequencing (and with it the
		// planSchemaOrgFallback call) moved to the application recovery helper.
		expect(session).not.toContain('planSchemaOrgFallback');
		expect(session).not.toContain('_extractSchemaOrgData');

		const helper = src('../../src/application/schema-org-fallback.ts');
		expect(helper).toContain('planSchemaOrgFallback(safeDoc, schemaText)');
	});

	test('module boundaries: strategies stay free of session/engine imports', () => {
		const dataModule = src('../../src/stages/find/schema-org-data.ts');
		for (const statement of dataModule.match(/^import[\s\S]*?from '.*';$/gm) ?? []) {
			expect(statement).toMatch(/from '\.\.\/\.\.\/utils\/unknown';/);
		}

		const fallbackModule = src('../../src/stages/find/schema-fallback.ts');
		for (const statement of fallbackModule.match(/^import[\s\S]*?from '.*';$/gm) ?? []) {
			expect(statement).toMatch(/from '\.\/(schema|locate)';/);
		}

		for (const module of [dataModule, fallbackModule]) {
			expect(module).not.toMatch(/from '\.\.\/\.\.\/(application|core|extractors|sources)/);
			expect(module).not.toMatch(/window\.|globalThis\.document/);
		}
	});
});
