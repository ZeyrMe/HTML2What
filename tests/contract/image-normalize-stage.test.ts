import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { imageRules } from '../../src/stages/normalize/images';
import { isBase64Placeholder } from '../../src/utils/image-placeholders';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { read, exportDocument } from '../../src/node';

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

// Historical comments in the migrated module may name the retired path;
// only real (non-comment) references are fail-closed offenders.
function stripComments(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
}

function findImageRule(selectorPrefix: string): {
	selector: string;
	transform: (el: Element, doc: Document) => Element;
} {
	const rule = imageRules.find(r => r.selector.startsWith(selectorPrefix));
	if (!rule || !rule.transform) {
		throw new Error(`Expected image rule matching '${selectorPrefix}'`);
	}
	return rule;
}

describe('RFC-6201 P6.1 — image normalize-stage contract', () => {
	test('fail-closed: retired src/elements/images.ts no longer exists', () => {
		expect(existsSync(join(srcRoot, 'elements/images.ts'))).toBe(false);
		expect(existsSync(join(srcRoot, 'elements/images.js'))).toBe(false);
	});

	test('fail-closed: production src has zero references to the legacy module path', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = stripComments(readFileSync(file, 'utf8'));
			if (/elements\/images/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: no dangling build/test alias maps into the retired module', () => {
		const configRoot = join(__dirname, '../..');
		for (const file of ['vitest.config.ts', 'package.json', 'tsconfig.json', 'tsconfig.node.json', 'tsconfig.tests.json']) {
			const full = join(configRoot, file);
			if (!existsSync(full)) continue;
			const text = readFileSync(full, 'utf8');
			expect(text.includes('elements/images'), `${file} references elements/images`).toBe(false);
		}
	});

	test('wiring: the pipeline keeps image rules out of orchestration', () => {
		const standardizeSource = readFileSync(join(srcRoot, 'stages/normalize/stage.ts'), 'utf8');
		const elementsSource = readFileSync(join(srcRoot, 'stages/normalize/elements.ts'), 'utf8');
		expect(elementsSource).toContain("imageRules");
		expect(standardizeSource).not.toContain('elements/images');
	});

	test('wiring: small-image removal consumes the shared placeholder utility, not the normalize stage', () => {
		const smallImagesSource = readFileSync(join(srcRoot, 'stages/filter/small-images.ts'), 'utf8');
		expect(smallImagesSource).toContain("from '../../utils/image-placeholders'");
		expect(smallImagesSource).not.toContain('elements/images');
		expect(smallImagesSource).not.toContain('stages/normalize');
	});

	test('fail-closed: no forwarding shell — normalize module imports, never re-exports, the placeholder helper', () => {
		const imagesSource = readFileSync(join(srcRoot, 'stages/normalize/images.ts'), 'utf8');
		expect(imagesSource).toContain("from '../../utils/image-placeholders'");
		// The header comment documents the migration and may name the retired
		// path; only non-comment references are fail-closed offenders.
		expect(stripComments(imagesSource)).not.toContain('elements/images');
		expect(/\bexport\b[^\n]*isBase64Placeholder/.test(imagesSource)).toBe(false);
	});

	test('fail-closed: picture transform uses local descendant traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/images.ts'), 'utf8');
		const pictureStart = source.indexOf("selector: 'picture'");
		const nextRule = source.indexOf("selector: 'uni-image-full-width'");
		expect(pictureStart).toBeGreaterThanOrEqual(0);
		expect(nextRule).toBeGreaterThan(pictureStart);
		const pictureTransform = source.slice(pictureStart, nextRule);
		const executable = stripComments(pictureTransform);
		expect(executable).toContain('childNodes');
		expect(executable).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
	});

	test('fail-closed: image candidate helpers use local traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/images.ts'), 'utf8');
		const containsStart = source.indexOf('function containsImage(');
		const findStart = source.indexOf('function findMainImage(');
		const captionStart = source.indexOf('function findCaption(');
		expect(containsStart).toBeGreaterThanOrEqual(0);
		expect(findStart).toBeGreaterThan(containsStart);
		expect(captionStart).toBeGreaterThan(findStart);
		const helpers = stripComments(source.slice(containsStart, captionStart));
		expect(helpers).toContain('childNodes');
		expect(helpers).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(helpers).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('fail-closed: caption discovery uses local descendant traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/normalize/images.ts'), 'utf8');
		const start = source.indexOf('function findCaption(');
		const end = source.indexOf('function hasMeaningfulCaption(');
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const captionSource = stripComments(source.slice(start, end));
		expect(captionSource).toContain('collectDescendants');
		expect(captionSource).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(captionSource).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('behavior: isBase64Placeholder keeps the 133-byte base64 threshold', () => {
		expect(isBase64Placeholder('data:image/gif;base64,AAAA')).toBe(true);
		expect(isBase64Placeholder('data:image/png;base64,' + 'A'.repeat(132))).toBe(true);
		expect(isBase64Placeholder('data:image/png;base64,' + 'A'.repeat(133))).toBe(false);
	});

	test('behavior: isBase64Placeholder skips SVG data URLs and non-data URLs', () => {
		expect(isBase64Placeholder('data:image/svg+xml;base64,AAAA')).toBe(false);
		expect(isBase64Placeholder('https://example.com/a.png')).toBe(false);
		expect(isBase64Placeholder('')).toBe(false);
	});

	test('behavior: lazy-load rule drops the placeholder src and promotes data-src', () => {
		const document = parseDocument(
			'<main><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" ' +
			'data-src="https://example.com/pic.jpg"></main>'
		);
		const img = document.querySelector('img')!;
		const rule = findImageRule('img[data-src]');
		rule.transform(img, document);
		expect(img.getAttribute('src')).toBe('https://example.com/pic.jpg');
		expect(img.hasAttribute('data-src')).toBe(false);
		expect(img.hasAttribute('data-srcset')).toBe(false);
		expect(img.hasAttribute('loading')).toBe(false);
	});

	test('behavior: lazy-load rule promotes data-srcset and strips lazy attributes', () => {
		const document = parseDocument(
			'<main><img loading="lazy" class="lazy" ' +
			'data-srcset="https://example.com/a.jpg 1x, https://example.com/b.jpg 2x"></main>'
		);
		const img = document.querySelector('img')!;
		const rule = findImageRule('img[data-src]');
		rule.transform(img, document);
		expect(img.getAttribute('srcset')).toBe('https://example.com/a.jpg 1x, https://example.com/b.jpg 2x');
		expect(img.hasAttribute('loading')).toBe(false);
		expect(img.classList.contains('lazy')).toBe(false);
	});

	test('behavior: picture rule selects the highest-resolution source and removes <source> nodes', () => {
		const document = parseDocument(
			'<main><picture>' +
			'<source media="(max-width: 600px)" srcset="https://cdn.example/a-400.jpg 400w">' +
			'<source media="(min-width: 601px)" srcset="https://cdn.example/a-800.jpg 800w, https://cdn.example/a-1600.jpg 1600w">' +
			'<img src="https://cdn.example/a-400.jpg">' +
			'</picture></main>'
		);
		const picture = document.querySelector('picture')!;
		const rule = findImageRule('picture');
		rule.transform(picture, document);
		expect(picture.querySelectorAll('source').length).toBe(0);
		const img = picture.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('https://cdn.example/a-800.jpg');
		expect(img.getAttribute('srcset')).toBe(
			'https://cdn.example/a-800.jpg 800w, https://cdn.example/a-1600.jpg 1600w'
		);
	});

	test('behavior: picture rule finds nested descendants in document order', () => {
		const document = parseDocument(
			'<main><picture><span><source srcset="https://cdn.example/first-800.jpg 800w"></span>' +
			'<div><img src="https://cdn.example/placeholder.jpg"></div>' +
			'<span><source srcset="https://cdn.example/second-1600.jpg 1600w"></span></picture></main>'
		);
		const picture = document.querySelector('picture')!;
		const rule = findImageRule('picture');
		rule.transform(picture, document);
		const img = picture.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('https://cdn.example/first-800.jpg');
		expect(picture.querySelectorAll('source').length).toBe(0);
	});

	test('behavior: span image wrapper with a meaningful caption becomes a figure', () => {
		const document = parseDocument(
			'<main><span><img src="https://example.com/photo.jpg">' +
			'<span class="image-caption">The lighthouse at dawn, restored 1962</span></span></main>'
		);
		const wrapper = document.querySelector('span')!;
		const rule = findImageRule('span:has(img)');
		const result = rule.transform(wrapper, document);
		expect(result.tagName.toLowerCase()).toBe('figure');
		expect(result.querySelector('img')?.getAttribute('src')).toBe('https://example.com/photo.jpg');
		expect(result.querySelector('figcaption')?.textContent?.trim()).toBe(
			'The lighthouse at dawn, restored 1962'
		);
	});

	test('behavior: complex image rules retain all images in a gallery', () => {
		const document = parseDocument(
			'<main><figure><div><picture><span><img src="https://example.com/hero.jpg"></span></picture>' +
			'</div><img src="https://example.com/secondary.jpg"><figcaption>Hero image caption</figcaption></figure></main>'
		);
		const figure = document.querySelector('figure')!;
		const rule = findImageRule('figure, p:has');
		const result = rule.transform(figure, document);
		expect(result.tagName.toLowerCase()).toBe('figure');
		expect(result.querySelector('img')?.getAttribute('src')).toBe('https://example.com/hero.jpg');
		expect(result.querySelectorAll('img')).toHaveLength(2);
		expect(result.querySelector('figcaption')?.textContent?.trim()).toBe('Hero image caption');
	});

	test.each([
		'Before <img src="photo.jpg"> after',
		'<span><img src="photo.jpg"></span><span>Nested article prose remains.</span>',
		'<span><img src="photo.jpg"><div><p>Deep block prose remains.</p></div></span>',
		'<img src="photo.jpg"><span class="caption">Short</span>',
		'<img src="photo.jpg"><br><img src="other.jpg">',
	])('behavior: image wrappers preserve unconsumed content: %s', content => {
		const document = parseDocument(`<main><span>${content}</span></main>`);
		const wrapper = document.querySelector('main > span')!;
		const before = wrapper.textContent;
		const sources = Array.from(wrapper.querySelectorAll('img'), img => img.getAttribute('src'));
		const result = findImageRule('span:has(img)').transform(wrapper, document);
		expect(result.textContent).toBe(before);
		expect(Array.from(result.querySelectorAll('img'), img => img.getAttribute('src'))).toEqual(sources);
	});

	test('behavior: caption conversion retains repeated words and inline semantics', () => {
		const document = parseDocument(
			'<main><span><img src="photo.jpg"><span class="caption">' +
			'<em>Very</em> <em>Very</em> old <a href="/source">photograph</a>.' +
			'</span></span></main>'
		);
		const result = findImageRule('span:has(img)').transform(document.querySelector('main > span')!, document);
		expect(result.querySelector('figcaption')?.textContent).toBe('Very Very old photograph.');
		expect(result.querySelectorAll('figcaption em')).toHaveLength(2);
		expect(result.querySelector('figcaption a')?.getAttribute('href')).toBe('/source');
	});

	test('behavior: figure conversion preserves prose outside the image and caption', () => {
		const document = parseDocument(
			'<figure><img src="photo.jpg"><figcaption>A meaningful caption.</figcaption>' +
			'<p>Additional article content.</p></figure>'
		);
		const figure = document.querySelector('figure')!;
		const result = findImageRule('figure, p:has').transform(figure, document);
		expect(result.querySelector('p')?.textContent).toBe('Additional article content.');
	});

	test('behavior: custom image captions retain every paragraph and its links', () => {
		const document = parseDocument(
			'<uni-image-full-width><img src="photo.jpg"><figcaption><div class="rich-text">' +
			'<p>First caption paragraph.</p><p>Second <a href="/credit">source</a>.</p>' +
			'</div></figcaption></uni-image-full-width>'
		);
		const result = findImageRule('uni-image-full-width').transform(document.querySelector('uni-image-full-width')!, document);
		expect(result.querySelector('figcaption')?.textContent).toBe('First caption paragraph.Second source.');
		expect(result.querySelectorAll('figcaption p')).toHaveLength(2);
		expect(result.querySelector('figcaption a')?.getAttribute('href')).toBe('/credit');
	});

	test.each([
		'<img src="first.jpg"><img src="second.jpg">',
		'Before <img src="first.jpg"> after',
		'<h3>Image details</h3><img src="first.jpg"><span>More explanation.</span>',
	])('behavior: mixed figure content survives both Profile construction and public read: %s', async content => {
		const fragment = `<figure>${content}<figcaption>A meaningful caption.</figcaption></figure>`;
		const document = parseDocument(`<html><body><main>${fragment}</main></body></html>`, 'https://example.com/article');
		const built = buildValidatedContentProfile(document, fragment);
		const result = await read(document, {
			url: 'https://example.com/article',
			rules: [{ id: 'article', match: { requiredSelectors: ['main'] }, content: ['main'] }]
		});
		for (const outcome of [built, result]) {
			expect(outcome.status).toBe('success');
			if (outcome.status !== 'success') throw new Error('Expected a valid Profile');
			const exported = exportDocument(outcome.profile, { format: 'html' });
			if (exported.status === 'failure') throw new Error(exported.error.message);
			const actual = parseDocument(`<html><body>${exported.output}</body></html>`).body;
			const expected = parseDocument(`<html><body>${fragment}</body></html>`).body;
			expect(actual.querySelectorAll('img')).toHaveLength(expected.querySelectorAll('img').length);
			for (const text of ['Before', 'after', 'Image details', 'More explanation.']) {
				if (expected.textContent?.includes(text)) expect(actual.textContent).toContain(text);
			}
		}
	});
});
