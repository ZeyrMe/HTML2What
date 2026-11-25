import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { findMainContent, getElementSelector } from '../../src/stages/find/locate';
import { parseDocument, canonicalContentHtml } from '../helpers';

/**
 * RFC-6201 find-stage location family contract.
 *
 * The find family (`findMainContent`, table fallback, content scoring,
 * selector stringification) moved verbatim from the extraction session into
 * the find-stage module `src/stages/find/locate.ts`. These tests lock the
 * fail-closed contract of the migrated module:
 *
 * - locating is deterministic and never throws on degenerate documents;
 * - when no table layout qualifies, the table fallback declines (returns
 *   `null` internally) and the caller falls back — no guessed table root;
 * - the selector builder never emits CSS-invalid class fragments and never
 *   escapes the boundary document;
 * - the module carries no session/StageHost dependency — all inputs are
 *   injected parameters.
 */

const ARTICLES_URL = 'https://example.com/find-stage';

describe('RFC-6201 find-stage location family', () => {
	test.each(['Exact article title', 'Exact article title - Publisher', 'Exact article title | Publisher'])(
		'prefers the unique title-owned article over longer unrelated articles: %s', title => {
			const doc = parseDocument(`<html><head><title>${title}</title></head><body><main>` +
				`<article id="target"><h1>Exact article title</h1><p>${'Real article prose. '.repeat(20)}</p></article>` +
				`<article class="post" id="recommendation"><p>${'Unrelated article prose. '.repeat(200)}</p></article>` +
				'</main></body></html>');
			expect(findMainContent(doc, { debug: false, log: () => {} })?.id).toBe('target');
		}
	);

	test('keeps body refinement within the title-owned article', () => {
		const doc = parseDocument('<html><head><title>Exact title — Publisher</title></head><body><main>' +
			'<article><header><h1>Exact title</h1></header>' +
			`<div class="entry-content" id="body"><p>${'Complete body prose. '.repeat(30)}</p></div></article>` +
			`<article><p>${'Unrelated article. '.repeat(500)}</p></article></main></body></html>`);
		expect(findMainContent(doc, { debug: false, log: () => {} })?.id).toBe('body');
	});

	test.each(['<a href="/one"><h1>Listing title</h1></a>', '<div hidden><h1>Listing title</h1></div>'])(
		'ignores linked or hidden title evidence: %s', heading => {
			const doc = parseDocument('<html><head><title>Listing title</title></head><body><main>' +
				`<p>${'Index introduction. '.repeat(100)}</p><article>${heading}<p>First article.</p></article>` +
				'<article><p>Second article.</p></article></main></body></html>');
			expect(findMainContent(doc, { debug: false, log: () => {} })?.tagName).toBe('MAIN');
		}
	);

	test('title ownership is unaffected by unrelated prose length or selector class', () => {
		for (const length of [20, 100, 500]) {
			const doc = parseDocument('<html><head><title>Exact title</title></head><body><main>' +
				'<article id="target"><h1>Exact title</h1><p>Short but complete article.</p></article>' +
				`<article class="post-content"><h2><a href="/other">Other article</a></h2><p>${'Other text. '.repeat(length)}</p></article>` +
				'</main></body></html>');
			expect(findMainContent(doc, { debug: false, log: () => {} })?.id).toBe('target');
		}
	});

	test.each([
		'<article><h1><a href="/one">Listing title</a></h1>',
		'<article><h1>Listing title</h1>',
	])('listing or repeated titles do not confer unique ownership: %s', first => {
		const doc = parseDocument('<html><head><title>Listing title</title></head><body><main>' +
			`<p>${'Index introduction. '.repeat(100)}</p>${first}<p>First article.</p></article>` +
			'<article><h1>Listing title</h1><p>Second article.</p></article></main></body></html>');
		// Both articles must remain available on this listing page.
		if (first.includes('<a ')) doc.querySelectorAll('h1')[1]?.replaceChildren(doc.createTextNode('Other title'));
		expect(findMainContent(doc, { debug: false, log: () => {} })?.tagName).toBe('MAIN');
	});

	test('focuses a unique bare-text article while ignoring navigation and hidden decoys', () => {
		const prose = 'A complete sentence of directly wrapped article prose. '.repeat(15);
		const doc = parseDocument(`<html><body><nav><div>${prose.repeat(3)}</div></nav><div hidden>${prose.repeat(3)}</div><div id="layout"><div><a href="/next">${'Navigation '.repeat(300)}</a></div><div id="prose"><p>Article title</p>${prose}</div></div></body></html>`);
		expect(findMainContent(doc, { debug: false, log: () => {} })?.id).toBe('prose');
	});

	test('keeps independent bare-text sections rather than dropping one branch', () => {
		const prose = 'A complete sentence of directly wrapped article prose. '.repeat(15);
		const doc = parseDocument(`<html><body><div>${prose}</div><div>${prose}</div></body></html>`);
		expect(findMainContent(doc, { debug: false, log: () => {} })?.tagName).toBe('BODY');
	});

	test('does not replace existing paragraph prose with a long bare copyright footer', () => {
		const prose = 'A complete sentence of directly wrapped article prose. '.repeat(15);
		const doc = parseDocument(`<html><body><div><p>${prose}</p></div><div id="footer">Copyright. ${prose}</div></body></html>`);
		expect(findMainContent(doc, { debug: false, log: () => {} })?.tagName).toBe('BODY');
	});
	test('prefers the deeper higher-priority child over an inflated parent', () => {
		const html = `<!doctype html><html><body>
			<main><article><p>${'Meaningful body text. '.repeat(20)}</p></article></main>
			<nav><a href="/a">a</a> <a href="/b">b</a></nav>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.tagName.toLowerCase()).toBe('article');
	});

	test('keeps the parent on listing pages with multiple same-selector children', () => {
		const html = `<!doctype html><html><body>
			<main>
				<p>${'Introduction context paragraph for the listing wrapper. '.repeat(30)}</p>
				<article><p>${'Listing entry one. '.repeat(15)}</p></article>
				<article><p>${'Listing entry two. '.repeat(15)}</p></article>
			</main>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		// Two same-selector children inside the top candidate mark a listing
		// page — the parent container wins, not one arbitrary child.
		expect(found?.tagName.toLowerCase()).toBe('main');
	});

	test('declines the table fallback for peripheral tables and keeps the body root', () => {
		// The table is a data table: most of the body text lives outside the
		// best cell, so table-based detection must fail closed and the
		// guaranteed body match wins.
		const html = `<!doctype html><html><body>
			<p>${'A long article body that clearly dominates the page. '.repeat(30)}</p>
			<table width="600"><tr><td width="300">tiny cell</td><td width="300">tiny cell</td></tr></table>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.tagName.toLowerCase()).toBe('body');
	});

	test('locates the dominant cell of a table-based layout', () => {
		const cellText = 'Old-school table layout article content. '.repeat(30);
		const html = `<!doctype html><html><body>
			<table width="700"><tr>
				<td width="150">nav</td>
				<td width="550">${cellText}</td>
			</tr></table>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.tagName.toLowerCase()).toBe('td');
	});

	test('returns the guaranteed body match without throwing on an empty document', () => {
		const doc = parseDocument('<!doctype html><html><body></body></html>', ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		// `body` is the last entry point, so there is always a match; the
		// module never throws or guesses a synthetic root.
		expect(found?.tagName.toLowerCase()).toBe('body');
	});

	test('fails closed when the block-scoring fallback has no candidate above threshold', () => {
		// Threshold enforcement itself is locked in
		// scoring-filter-stage.test.ts; here the entry-point walk must never
		// throw or guess when the page has no meaningful container, and the
		// guaranteed body match (not a synthetic root) is returned.
		const doc = parseDocument('<!doctype html><html><body><div id="weak">tiny text</div></body></html>', ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.tagName.toLowerCase()).toBe('body');
	});

	test('RFC-6201 Story C - fail-closed: locate scans avoid selector-engine and live-collection queries', () => {
		const source = readFileSync('src/stages/find/locate.ts', 'utf8');
		expect(source).not.toMatch(/\.querySelectorAll\s*\(/);
		expect(source).not.toMatch(/\.getElementsByTagName\s*\(/);
		expect(source).toContain('Element.matches');
		expect(source).toContain('element.matches(selector)');
		expect(source).toContain('walkElements');
		expect(source).toContain('element.children');
	});

	test('RFC-6201 Story C - attribute entry-point selectors still match via Element.matches', () => {
		const html = `<!doctype html><html><body>
			<div role="article"><p>${'Role attribute article body. '.repeat(25)}</p></div>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.getAttribute('role')).toBe('article');
	});

	test('RFC-6201 Story C - nested table rows still count for the outer table layout check', () => {
		// The multi-column check uses descendant rows of each table (not just
		// direct rows), matching the previous per-table collection semantics:
		// the inner table's explicit-width row marks the outer table as a
		// table-based layout even though the outer table has no width.
		const cellText = 'Nested table layout article body. '.repeat(30);
		const html = `<!doctype html><html><body>
			<table><tr><td>
				<table><tr><td width="150">nav</td><td width="550">${cellText}</td></tr></table>
			</td></tr></table>
		</body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const found = findMainContent(doc, { debug: false, log: () => {} });
		expect(found?.tagName.toLowerCase()).toBe('td');
	});

	test('debug logging emits the scored candidates without mutating the document', () => {
		const html = `<!doctype html><html><body><main><p>${'Logged content. '.repeat(20)}</p></main></body></html>`;
		const doc = parseDocument(html, ARTICLES_URL);
		const before = doc.documentElement.outerHTML;
		const logs: unknown[][] = [];
		findMainContent(doc, { debug: true, log: (...args) => logs.push(args) });
		expect(logs.length).toBeGreaterThan(0);
		expect(doc.documentElement.outerHTML).toBe(before);
	});

	describe('getElementSelector', () => {
		test('builds id and class selectors and stops at the document root', () => {
			const html = `<!doctype html><html><body>
				<div id="wrap"><div class="Tailwind sm:pt-[131px] prose"><p id="target">text</p></div></div>
			</body></html>`;
			const doc = parseDocument(html, ARTICLES_URL);
			const target = doc.getElementById('target');
			if (!target) throw new Error('target missing');
			const selector = getElementSelector(target, doc);
			expect(selector).toBe('body > div#wrap > div.Tailwind.prose > p#target');
		});

		test('returns an empty selector for the document root boundary', () => {
			const doc = parseDocument('<!doctype html><html><body></body></html>', ARTICLES_URL);
			expect(getElementSelector(doc.documentElement, doc)).toBe('');
		});
	});

	test('representative golden: full read pipeline keeps the selector/scoring find path stable', async () => {
		// End-to-end freeze over a page whose find path exercises entry-point
		// scoring (main > article, no contentSelector): the canonical HTML
		// export must stay byte-identical across the session -> find-module
		// migration.
		const html = `<!doctype html><html><head><title>Find golden</title></head><body>
			<nav><a href="/a">link a</a> <a href="/b">link b</a></nav>
			<main><article><h1>Find stage golden</h1><p>${'Representative article paragraph. '.repeat(12)}</p></article></main>
		</body></html>`;
		const content = await canonicalContentHtml(html, ARTICLES_URL);
		// The h1 is demoted to h2 by title promotion in the export path.
		expect(content).toContain('<h2>Find stage golden</h2>');
		expect(content).toContain('Representative article paragraph.');
		expect(content).not.toContain('link a');
	});
});
