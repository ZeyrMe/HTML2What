import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { findElementBySchemaText, getSchemaText } from '../../src/stages/find/schema';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 find-stage schema.org text family contract.
 *
 * The schema family (`getSchemaText`, `findElementBySchemaText`) moved
 * verbatim from the extraction session into the find-stage module
 * `src/stages/find/schema.ts`. These tests lock the fail-closed contract of
 * the migrated module:
 *
 * - text/articleBody/@graph precedence, nested-array recursion, and the
 *   depth cap (10) are unchanged;
 * - empty / non-string / absent inputs fail closed to `''` or `null`;
 * - element matching uses the first-paragraph search phrase, the 80% word
 *   threshold, smallest-element selection, and skips the root;
 * - ports / session / application wiring actually routes through the new
 *   module (source-level lock).
 */

const SCHEMA_URL = 'https://example.com/find-schema';

function src(rel: string): string {
	return readFileSync(join(__dirname, rel), 'utf8');
}

describe('RFC-6201 find-stage schema.org text family', () => {
	test('extracts item.text before item.articleBody', () => {
		expect(getSchemaText({ text: 'text value', articleBody: 'article value' })).toBe('text value');
	});

	test('extracts articleBody when text is absent or non-string', () => {
		expect(getSchemaText({ articleBody: 'article value' })).toBe('article value');
		expect(getSchemaText({ text: 42, articleBody: 'article value' })).toBe('article value');
	});

	test('traverses @graph arrays and nested arrays in document order', () => {
		const data = [
			{ '@type': 'WebSite' },
			{ '@graph': [{ '@type': 'Person' }, { text: 'graph text' }] },
		];
		expect(getSchemaText(data)).toBe('graph text');
		// Nested arrays before @graph in iteration order win.
		expect(getSchemaText([[{ articleBody: 'nested early' }], { text: 'late' }])).toBe('nested early');
	});

	test('caps recursion at depth 10', () => {
		// Ten levels of nested arrays below the top-level object: reachable.
		let reachable: unknown = { text: 'deep text' };
		for (let i = 0; i < 10; i++) reachable = [reachable];
		expect(getSchemaText(reachable)).toBe('deep text');

		// Eleven nested arrays: the text object sits at depth 11 and must be
		// unreachable (the guard rejects `depth > 10`).
		let unreachable: unknown = { text: 'too deep' };
		for (let i = 0; i < 12; i++) unreachable = [unreachable];
		expect(getSchemaText(unreachable)).toBe('');
	});

	test('fails closed on empty and non-object inputs', () => {
		expect(getSchemaText(null)).toBe('');
		expect(getSchemaText(undefined)).toBe('');
		expect(getSchemaText('')).toBe('');
		expect(getSchemaText(0)).toBe('');
		expect(getSchemaText(false)).toBe('');
		expect(getSchemaText({ description: 'no text field' })).toBe('');
		expect(getSchemaText([{}, { '@type': 'Article' }])).toBe('');
	});

	test('returns the first matching text across array items', () => {
		expect(getSchemaText([{ '@type': 'WebPage' }, { articleBody: 'first' }, { text: 'second' }])).toBe('first');
	});

	test('locates the smallest element containing the first-paragraph phrase', () => {
		const body = 'Intro paragraph text that starts the article body. ';
		const schemaText = `${body.repeat(5)}\n\nSecond paragraph follows here.`;
		const doc = parseDocument(`<!doctype html><html><body>
			<main>
				<article><p>${body.repeat(5)}</p><p>Second paragraph follows here.</p></article>
			</main>
		</body></html>`, SCHEMA_URL);
		const root = doc.body as Element;
		const match = findElementBySchemaText(root, schemaText);
		// The <p> contains the whole first paragraph and is smaller than the
		// wrapping <article>: smallest qualifying element wins.
		expect(match?.tagName.toLowerCase()).toBe('p');
		// A wrapper whose extra content inflates its word count never beats its
		// smaller qualifying child.
		const doc2 = parseDocument(`<!doctype html><html><body>
			<article><p>${body.repeat(5)}</p><aside>Unrelated aside filler text repeated over and over again.</aside></article>
		</body></html>`, SCHEMA_URL);
		const match2 = findElementBySchemaText(doc2.body as Element, schemaText);
		expect(match2?.tagName.toLowerCase()).toBe('p');
	});

	test('fails closed on empty / whitespace-only schema text', () => {
		const doc = parseDocument('<!doctype html><html><body><p>x</p></body></html>', SCHEMA_URL);
		const root = doc.body as Element;
		expect(findElementBySchemaText(root, '')).toBeNull();
		expect(findElementBySchemaText(root, '   \n\n  ')).toBeNull();
	});

	test('skips the root element even when it contains the phrase', () => {
		const text = 'Root-anchored article text that only lives in the body itself.';
		const doc = parseDocument(`<!doctype html><html><body>${text}</body></html>`, SCHEMA_URL);
		const root = doc.body as Element;
		expect(findElementBySchemaText(root, text)).toBeNull();
	});

	test('enforces the 80% word threshold', () => {
		const paragraph = 'Deterministic article body sentence used for threshold checks. ';
		const schemaText = paragraph.repeat(20);
		const doc = parseDocument(`<!doctype html><html><body>
			<article><p>${paragraph.repeat(5)}</p></article>
		</body></html>`, SCHEMA_URL);
		// 5/20 = 25% of schema words: below the 80% threshold — no match.
		expect(findElementBySchemaText(doc.body as Element, schemaText)).toBeNull();

		const doc2 = parseDocument(`<!doctype html><html><body>
			<article><p>${paragraph.repeat(18)}</p></article>
		</body></html>`, SCHEMA_URL);
		// 18/20 = 90%: matches.
		const match = findElementBySchemaText(doc2.body as Element, schemaText);
		expect(match?.tagName.toLowerCase()).toBe('article');
	});

	test('search phrase is limited to the first paragraph (first 100 chars)', () => {
		const first = 'First paragraph opening that anchors the search phrase here. ';
		const second = 'Second paragraph text that never matches any element in the DOM.';
		const schemaText = `${first.repeat(3)}\n\n${second}`;
		// The DOM element contains the first paragraph plus extra body text so
		// it clears the 80% word threshold, but only the first paragraph is
		// used as the search phrase.
		const doc = parseDocument(`<!doctype html><html><body>
			<article><p>${first.repeat(3)} Additional trailing body sentences pad the word count past the threshold.</p></article>
		</body></html>`, SCHEMA_URL);
		const match = findElementBySchemaText(doc.body as Element, schemaText);
		expect(match?.tagName.toLowerCase()).toBe('article');
	});

	test('wiring: ports, session, and application route through the new module', () => {
		// RFC-6201 Store C third narrow batch: the schema calls moved verbatim
		// into the find-stage locate-content module; the canonical find stage
		// routes through that boundary (ports no longer wires find at all).
		const ports = src('../../src/stages/ports.ts');
		const findStage = src('../../src/stages/find/canonical-stage.ts');
		expect(findStage).toContain("from './locate-content'");
		expect(findStage).not.toContain("from './schema'");
		expect(ports).not.toContain("from './find/locate-content'");
		expect(ports).not.toContain("from './find/schema'");
		const locateContent = src('../../src/stages/find/locate-content.ts');
		expect(locateContent).toContain("from './schema'");
		expect(locateContent).toContain('getSchemaText(input.schemaOrgData)');
		expect(locateContent).toContain('findElementBySchemaText(input.clone.body, schemaText)');
		expect(ports).not.toContain('_getSchemaText');
		expect(ports).not.toContain('_findElementBySchemaText');

		const session = src('../../src/application/extraction-session.ts');
		expect(session).toContain("from '../stages/find/schema-org-data'");
		expect(session).not.toContain('planSchemaOrgFallback');
		expect(session).not.toContain('applySchemaOrgFallback');
		expect(session).not.toContain('_getSchemaText');
		expect(session).not.toContain('_findElementBySchemaText');
		expect(session).not.toContain('_extractSchemaOrgData');

		// RFC-6201 Story B: the fallback sequencing moved to the application
		// recovery helper; the plan is computed there against a sanitized clone.
		const helper = src('../../src/application/schema-org-fallback.ts');
		expect(helper).toContain("from '../stages/find/schema-fallback'");
		expect(helper).toContain('planSchemaOrgFallback(safeDoc, schemaText)');

		const extract = src('../../src/application/extract.ts');
		expect(extract).not.toContain('_getSchemaText');

		// RFC-6201 Story B/D: the schema text consumption for the attempt
		// retry policy now lives in the canonical attempt policy executor.
		const policy = src('../../src/application/canonical-attempt-policy.ts');
		expect(policy).toContain("from '../stages/find/schema'");
		expect(policy).toContain('getSchemaText(');
		expect(policy).not.toContain('_getSchemaText');
	});

	test('module boundary: schema.ts imports only shared utils', () => {
		const module = src('../../src/stages/find/schema.ts');
		const imports = module.match(/^import[\s\S]*?from '.*';$/gm) ?? [];
		expect(imports.length).toBeGreaterThan(0);
		for (const statement of imports) {
			expect(statement).toMatch(/from '\.\.\/\.\.\/(utils|utils\/unknown)';/);
		}
		expect(module).not.toMatch(/window\.|globalThis\.document/);
	});

	test('local traversal contract: static childNodes DFS, root-excluding', () => {
		// RFC-6201 Story C: `findElementBySchemaText` must not rely on
		// `querySelectorAll` — the scan is a static, document-order DFS over
		// `childNodes` that never visits the root element itself.
		const module = src('../../src/stages/find/schema.ts');
		expect(module).not.toContain('querySelectorAll');
		expect(module).toContain('collectDescendants(root, allElements)');

		// Detached-root semantics: the scan works on detached trees too.
		const doc = parseDocument('<!doctype html><html><body><p>old</p></body></html>', SCHEMA_URL);
		const detached = doc.createElement('div');
		const p = doc.createElement('p');
		p.textContent = 'Detached subtree body text that mirrors the schema words.';
		detached.appendChild(p);
		const text = 'Detached subtree body text that mirrors the schema words.';
		const match = findElementBySchemaText(detached, text);
		expect(match).toBe(p);
		// The detached root itself is never returned.
		detached.appendChild(doc.createTextNode(' Root padding words.'));
		expect(findElementBySchemaText(detached, text)).toBe(p);
	});
});
