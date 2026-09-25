import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { removeCoverImage } from '../../src/stages/normalize/media-resources';

const source = readFileSync('src/stages/normalize/media-resources.ts', 'utf8');

function body(html: string): Element {
	return parseDocument(`<html><body>${html}</body></html>`).body;
}

describe('RFC-6201 — removeCoverImage local-walk contract', () => {
	test('fail-closed: cover discovery is root-scoped and selector-free', () => {
		const start = source.indexOf('export function removeCoverImage(');
		const end = source.indexOf('export function deduplicateMediaImages(');
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const implementation = source.slice(start, end).replace(/\/\/.*$/gm, '');
		expect(implementation).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(implementation).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('preserves document order and excludes the injected root itself', () => {
		const document = parseDocument('<img src="https://example.com/cover.jpg"><div><img src="https://example.com/cover.jpg?variant=2"></div>');
		const root = document.querySelector('img');
		if (!root) throw new Error('root image missing');
		expect(removeCoverImage(root, 'https://example.com/cover.jpg')).toBeUndefined();
		expect(root.getAttribute('src')).toBe('https://example.com/cover.jpg');
	});

	test('keeps a matching image inside a captioned figure while returning its best URL', () => {
		const root = body('<div><figure><div><img src="https://example.com/cover.jpg" srcset="https://example.com/cover-1200.jpg 1200w"></div><figcaption>Credit</figcaption></figure></div>');
		expect(removeCoverImage(root, 'https://example.com/cover.jpg')).toBe('https://example.com/cover-1200.jpg');
		expect(root.querySelectorAll('img')).toHaveLength(1);
	});

	test('removes the first matching descendant outside a captioned figure', () => {
		const root = body('<section><p><img src="https://example.com/cover.jpg"></p><p><img src="https://example.com/cover.jpg"></p></section>');
		expect(removeCoverImage(root, 'https://example.com/cover.jpg')).toBe('https://example.com/cover.jpg');
		expect(root.querySelectorAll('img')).toHaveLength(1);
	});
});
