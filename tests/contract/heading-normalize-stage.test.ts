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

	test('fail-closed: normalize/pipeline.ts no longer defines standardizeHeadings locally', () => {
		const standardizeSource = readFileSync(join(srcRoot, 'stages/normalize/pipeline.ts'), 'utf8');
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

	test('behavior: permalink anchor text does not affect the title comparison', () => {
		const document = parseDocument(
			'<main><h2>My Page Title <a class="permalink" href="#s">¶</a></h2><p>body</p></main>'
		);
		const root = document.querySelector('main')!;
		standardizeHeadingTitles(root, 'My Page Title', document);
		expect(root.querySelectorAll('h2').length).toBe(0);
	});

	test('ports: the pipeline imports from the normalize stage boundary', () => {
		const standardizeSource = readFileSync(join(srcRoot, 'stages/normalize/pipeline.ts'), 'utf8');
		expect(standardizeSource).toContain("'./headings'");
		expect(standardizeSource).not.toContain('elements/headings');
	});
});
