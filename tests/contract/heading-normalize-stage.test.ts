import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import {
	headingRules,
	isPermalinkAnchor,
	removePermalinkAnchors,
	standardizeHeadingTitles
} from '../../src/stages/normalize/headings';

const srcRoot = join(__dirname, '../../src');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 P6.1 — heading normalize-stage contract', () => {
	test('fail-closed: retired src/elements/headings.ts no longer exists', () => {
		expect(existsSync(join(srcRoot, 'elements/headings.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'elements/headings.js'))).toBe(false);
	});

	test('fail-closed: production src has zero references to the legacy module path', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8');
			if (/elements\/headings/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: permalink cleanup uses explicit local recursion instead of a root selector scan', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/headings.ts'), 'utf8');
		expect(source).not.toContain("'h1 a, h2 a, h3 a, h4 a, h5 a, h6 a, a.permalink, a.anchor-link, a.heading-anchor'");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+collect|const\s+collect/);
	});

	test('fail-closed: heading module contains no executable DOM selector traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/headings.ts'), 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/\/\/.*$/gm, '');
		expect(source).not.toMatch(/\.\s*(?:querySelector(?:All)?|getElementsByTagName|closest)\s*\(/);
	});

	test('behavior: heading rule rewrites heading with lowercase tag, allowed attrs, and no permalink anchors', () => {
		const document = parseDocument(
			'<main><h2 id="section" aria-label="keep" data-x="drop-me"><a href="#section">#</a> Keep what matters</h2></main>'
		);
		const heading = document.querySelector('h2')!;
		const rule = headingRules[0];
		if (!rule) throw new Error('Expected heading rule');
		const rewritten = rule.transform(heading);
		expect(rewritten.tagName.toLowerCase()).toBe('h2');
		// `id` and unknown attributes are stripped; allowed attributes survive.
		expect(rewritten.getAttribute('id')).toBeNull();
		expect(rewritten.getAttribute('aria-label')).toBe('keep');
		expect(rewritten.getAttribute('data-x')).toBeNull();
		expect(rewritten.textContent).toBe('Keep what matters');
		expect(rewritten.outerHTML).toBe('<h2 aria-label="keep">Keep what matters</h2>');
	});

	test('behavior: heading serialization stays lowercase for all levels', () => {
		for (let level = 1; level <= 6; level++) {
			const document = parseDocument(
				`<main><h${level}><a href="#s">#</a> Title ${level}</h${level}></main>`
			);
			const heading = document.querySelector(`h${level}`)!;
			const rule = headingRules[0];
			if (!rule) throw new Error('Expected heading rule');
			expect(rule.transform(heading).outerHTML).toBe(
				`<h${level}>Title ${level}</h${level}>`
			);
		}
	});

	test('behavior: removePermalinkAnchors drops navigation links and keeps heading text', () => {
		const document = parseDocument(
			'<main><h3>Title <a class="permalink" href="./x">¶</a>' +
			'<a href="https://example.com/page">real link</a></h3></main>'
		);
		const heading = document.querySelector('h3')!;
		removePermalinkAnchors(heading);
		expect(heading.querySelectorAll('a').length).toBe(1);
		expect(heading.querySelector('a')?.getAttribute('href')).toBe('https://example.com/page');
		expect(heading.textContent?.trim()).toBe('Title real link');
	});

	test('behavior: permalink cleanup preserves an injected root anchor', () => {
		const document = parseDocument('<a id="root" class="permalink" href="#root">root</a>');
		const root = document.getElementById('root')!;
		removePermalinkAnchors(root);
		expect(root.isConnected).toBe(true);
		expect(root.tagName.toLowerCase()).toBe('a');
	});

	test('behavior: class-like substrings outside headings are not selector matches', () => {
		const document = parseDocument(
			'<div id="root"><a class="notpermalink" href="./keep">keep</a>' +
			'<a class="anchor-link-extra" href="./keep-too">keep too</a></div>'
		);
		const root = document.getElementById('root')!;
		removePermalinkAnchors(root);
		expect(root.querySelectorAll('a')).toHaveLength(2);
	});

	test('behavior: isPermalinkAnchor classification is unchanged', () => {
		const document = parseDocument(
			'<main><a id="a" href="#frag">x</a>' +
			'<a id="b" title="Permalink">x</a>' +
			'<a id="c" class="anchor-link">¶</a>' +
			'<a id="d" href="https://example.com">real</a>' +
			'<span id="e">not an anchor</span></main>'
		);
		const q = (id: string) => document.querySelector(`#${id}`)!;
		expect(isPermalinkAnchor(q('a'))).toBe(true);
		expect(isPermalinkAnchor(q('b'))).toBe(true);
		expect(isPermalinkAnchor(q('c'))).toBe(true);
		expect(isPermalinkAnchor(q('d'))).toBe(false);
		expect(isPermalinkAnchor(q('e'))).toBe(false);
	});

	test('fail-closed: normalize/stage.ts no longer defines standardizeHeadings locally', () => {
		const standardizeSource = readFileSync(join(srcRoot, 'stages/normalize/stage.ts'), 'utf8');
		expect(standardizeSource).not.toMatch(/function\s+standardizeHeadings\b/);
		expect(standardizeSource).toContain("standardizeHeadingTitles(element, metadata.title, doc)");
	});

	test('behavior: standardizeHeadingTitles demotes H1 to H2 and keeps allowed attributes', () => {
		const document = parseDocument(
			'<main><h1 id="drop" aria-label="keep" data-x="drop">First</h1><h2>Second</h2></main>'
		);
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, 'Unrelated title', document);
		expect(root.querySelectorAll('h1').length).toBe(0);
		const h2s = root.querySelectorAll('h2');
		expect(h2s.length).toBe(2);
		expect(h2s[0]?.getAttribute('aria-label')).toBe('keep');
		expect(h2s[0]?.getAttribute('id')).toBeNull();
		expect(h2s[0]?.getAttribute('data-x')).toBeNull();
		expect(h2s[0]?.textContent?.trim()).toBe('First');
	});

	test('behavior: standardizeHeadingTitles removes the first H2 matching the metadata title', () => {
		const document = parseDocument(
			'<main><h2>My Page Title</h2><h2>My Page Title</h2><p>body</p></main>'
		);
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, 'My Page Title', document);
		const h2s = root.querySelectorAll('h2');
		expect(h2s.length).toBe(1);
		expect(h2s[0]?.textContent?.trim()).toBe('My Page Title');
	});

	test('behavior: standardizeHeadingTitles excludes supplied root and sibling headings', () => {
		const document = parseDocument(
			'<div id="outer"><h2 id="root">Root Title</h2>' +
			'<section id="scope"><h1>Converted</h1></section>' +
			'<h2 id="sibling">Root Title</h2></div>'
		);
		const root = document.getElementById('root')!;
		standardizeHeadingTitles(root, 'Root Title', document);
		// A heading passed as the root is not part of descendant matching.
		expect(root.isConnected).toBe(true);
		expect(root.textContent).toBe('Root Title');
		expect(document.getElementById('sibling')?.textContent).toBe('Root Title');

		const scope = document.getElementById('scope')!;
		standardizeHeadingTitles(scope, 'Other', document);
		expect(scope.querySelector('h1')).toBeNull();
		expect(scope.querySelector('h2')?.textContent).toBe('Converted');
		expect(document.getElementById('sibling')?.textContent).toBe('Root Title');
	});

	test('behavior: converted H1 matching the metadata title is removed as the first H2', () => {
		// The h2 collection is re-read after the h1 -> h2 conversion, so a
		// demoted heading that matches the title is a removal candidate.
		const document = parseDocument('<main><h1>My Page Title</h1><p>body</p></main>');
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, 'My Page Title', document);
		expect(root.querySelectorAll('h1, h2').length).toBe(0);
	});

	test('behavior: an empty metadata title never removes a heading', () => {
		const document = parseDocument('<main><h2>Title Text</h2><p>body</p></main>');
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, '', document);
		expect(root.querySelectorAll('h2').length).toBe(1);
	});

	test('behavior: permalink anchor text does not affect the title comparison', () => {
		const document = parseDocument(
			'<main><h2>My Page Title <a class="permalink" href="#s">¶</a></h2><p>body</p></main>'
		);
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, 'My Page Title', document);
		expect(root.querySelectorAll('h2').length).toBe(0);
	});

	test('ports: the pipeline imports from the normalize stage boundary', () => {
		const standardizeSource = readFileSync(join(srcRoot, 'stages/normalize/stage.ts'), 'utf8');
		expect(standardizeSource).toContain("'./headings'");
		expect(standardizeSource).not.toContain('elements/headings');
	});
});
