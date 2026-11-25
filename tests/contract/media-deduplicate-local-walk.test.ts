import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { deduplicateMediaImages } from '../../src/stages/normalize/media-resources';

const source = readFileSync('src/stages/normalize/media-resources.ts', 'utf8');

function body(html: string): Element {
	return parseDocument(`<html><body>${html}</body></html>`).body;
}

describe('RFC-6201 — deduplicateMediaImages local-walk contract', () => {
	test('fail-closed: media dedup family has no selector or closest traversal', () => {
		const start = source.indexOf('function pickBestImage(');
		const end = source.indexOf('\nexport function deduplicateMediaImages(');
		const dedupStart = source.indexOf('export function deduplicateMediaImages(');
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		expect(dedupStart).toBeGreaterThan(end);
		const implementation = source.slice(start).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
		expect(implementation).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(implementation).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('deduplicates nested figure images by the best candidate', () => {
		const root = body('<main><figure><div><img alt="Hero" src="https://cdn.example/hero-small.jpg"><span><img alt="Hero" src="https://cdn.example/hero-large.jpg" srcset="https://cdn.example/hero-small.jpg 320w, https://cdn.example/hero-large.jpg 1200w"></span></div></figure></main>');
		const result = deduplicateMediaImages(root, [], 'https://example.com/article');
		expect(result.removedCount).toBe(1);
		expect(Array.from(root.querySelectorAll('figure img')).map(img => img.getAttribute('src'))).toEqual(['https://cdn.example/hero-large.jpg']);
	});

	test('does not collapse a noscript image into a live figure image', () => {
		const root = body('<figure><noscript><img alt="Hero" src="https://cdn.example/hero-noscript.jpg"></noscript><img alt="Hero" src="https://cdn.example/hero-live.jpg"></figure>');
		const result = deduplicateMediaImages(root, [], 'https://example.com/article');
		expect(result.removedCount).toBe(0);
		expect(root.querySelectorAll('img')).toHaveLength(2);
	});

	test('collapses adjacent lazy-load duplicates through wrapper-only markup', () => {
		const root = body('<p><img alt="Hero" src="https://cdn.example/hero-small.jpg"><span> </span><img alt="Hero" src="https://cdn.example/hero-large.jpg" srcset="https://cdn.example/hero-small.jpg 320w, https://cdn.example/hero-large.jpg 1200w"></p>');
		const result = deduplicateMediaImages(root, [], 'https://example.com/article');
		expect(result.removedCount).toBe(1);
		expect(root.querySelectorAll('img')).toHaveLength(1);
		expect(root.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/hero-large.jpg');
	});

	test('keeps same-alt images separated by visible text', () => {
		const root = body('<p><img alt="Hero" src="https://cdn.example/hero-one.jpg">caption<img alt="Hero" src="https://cdn.example/hero-two.jpg"></p>');
		const result = deduplicateMediaImages(root, [], 'https://example.com/article');
		expect(result.removedCount).toBe(0);
		expect(root.querySelectorAll('img')).toHaveLength(2);
	});

	test.each(['', 'image'])('keeps distinct gallery and adjacent resources with alt="%s"', alt => {
		for (const wrapper of ['figure', 'p']) {
			const root = body(`<${wrapper}><img alt="${alt}" src="https://cdn.example/photo?id=one">` +
				`<img alt="${alt}" src="https://cdn.example/photo?id=two"></${wrapper}>`);
			expect(deduplicateMediaImages(root, [], 'https://example.com/article').removedCount).toBe(0);
			expect(root.querySelectorAll('img')).toHaveLength(2);
		}
	});

	test('collapses a run of anonymous responsive duplicates while retaining its best resource', () => {
		const root = body('<figure><img src="small.jpg"><img src="medium.jpg" srcset="small.jpg 320w, medium.jpg 640w">' +
			'<img src="large.jpg?w=1200" srcset="medium.jpg 640w, large.jpg?w=1200 1200w"></figure>');
		expect(deduplicateMediaImages(root, [], 'https://example.com/article').removedCount).toBe(2);
		expect(root.querySelector('img')?.getAttribute('src')).toBe('large.jpg?w=1200');
	});

	test('removes a standalone lightbox duplicate but keeps the linked thumbnail', () => {
		const root = body('<div><a href="https://cdn.example/full.jpg"><img src="https://cdn.example/thumb.jpg"></a><img src="https://cdn.example/full.jpg"></div>');
		const result = deduplicateMediaImages(root, [], 'https://example.com/article');
		expect(result.removedCount).toBe(1);
		expect(root.querySelectorAll('img')).toHaveLength(1);
		expect(root.querySelector('a img')?.getAttribute('src')).toBe('https://cdn.example/thumb.jpg');
	});
});
