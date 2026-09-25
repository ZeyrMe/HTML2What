import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { collectMetaTags } from '../../src/application/meta-tags';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 Story B: meta-tag collection helper contract.
 *
 * `collectMetaTags` in `src/application/meta-tags.ts` is the source-independent
 * relocation of the extraction session's `_collectMetaTags()` /
 * `_decodeHTMLEntities()` pair. These tests lock:
 *
 * - meta/property/content collection in document order;
 * - HTML-entity decoding of `content` (historical session semantics);
 * - tags without a `content` attribute (or with an empty one) are ignored;
 * - the session no longer defines the two private methods and routes through
 *   the helper (source-level lock);
 * - the helper is the only production source containing the collection logic.
 */

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

describe('RFC-6201 meta-tag collection helper', () => {
	test('collects name, property and content in document order', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<meta charset="utf-8">
			<meta name="author" content="Alice">
			<meta property="og:title" content="Title">
			<meta name="twitter:site" property="og:site_name" content="Both">
		</head><body></body></html>`);
		expect(collectMetaTags(doc)).toEqual([
			{ name: 'author', property: null, content: 'Alice' },
			{ name: null, property: 'og:title', content: 'Title' },
			{ name: 'twitter:site', property: 'og:site_name', content: 'Both' }
		]);
	});

	test('decodes HTML entities in content', () => {
		const doc = parseDocument(
			'<!doctype html><html><head><meta name="description" content="A &amp; B &lt;tag&gt; &#39;q&#39;"></head><body></body></html>'
		);
		expect(collectMetaTags(doc)).toEqual([
			{ name: 'description', property: null, content: 'A & B <tag> \'q\'' }
		]);
	});

	test('ignores meta tags without content', () => {
		const doc = parseDocument(`<!doctype html><html><head>
			<meta charset="utf-8">
			<meta name="viewport" content="width=device-width">
			<meta name="no-content">
			<meta property="og:empty" content="">
		</head><body></body></html>`);
		expect(collectMetaTags(doc)).toEqual([
			{ name: 'viewport', property: null, content: 'width=device-width' }
		]);
	});

	test('collects body meta tags too (querySelectorAll semantics)', () => {
		const doc = parseDocument(
			'<!doctype html><html><body><meta name="in-body" content="yes"></body></html>'
		);
		expect(collectMetaTags(doc)).toEqual([{ name: 'in-body', property: null, content: 'yes' }]);
	});
});

describe('RFC-6201 meta-tag helper session wiring locks', () => {
	test('session routes through the helper and no longer defines the private methods', () => {
		const session = src('../../src/application/extraction-session.ts');
		expect(session).toContain("from './meta-tags'");
		expect(session).toContain('collectMetaTags(this.doc)');
		expect(session).not.toContain('_collectMetaTags');
		expect(session).not.toContain('_decodeHTMLEntities');
	});

	test('the helper is the only production source with the collection logic', () => {
		const helper = src('../../src/application/meta-tags.ts');
		expect(helper).toContain('export function collectMetaTags');
		expect(helper).not.toMatch(/from '\.\.\/?(application\/(extraction-session|extract|errors)|stages|core|sources|extractors)/);
		expect(helper).not.toMatch(/ExtractionSession|StageHost|Defuddle/);
	});

	test('helper imports stay within types + utils (source-independent)', () => {
		const helper = src('../../src/application/meta-tags.ts');
		for (const statement of helper.match(/^import[\s\S]*?from '.*';$/gm) ?? []) {
			expect(statement).toMatch(/from '\.\.\/(types|utils\/dom)';/);
		}
	});
});
