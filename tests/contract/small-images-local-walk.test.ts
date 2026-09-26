import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { findSmallImages, removeSmallImages } from '../../src/stages/filter/small-images';

const source = readFileSync('src/stages/filter/small-images.ts', 'utf8');

describe('RFC-6201 — small-images local-walk contract', () => {
	test('fail-closed: traversal is root-scoped and selector-free', () => {
		expect(source).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*getElementsByTagName(NS)?\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
		expect(source).toMatch(/function collectImgSvgElements\(/);
		expect(source).toMatch(/function hasElementAncestor\(/);
	});

	test('findSmallImages keeps document order and static snapshot semantics', () => {
		const doc = parseDocument(
			'<img src="data:image/svg+xml;base64,PHN2Zy8+" width="10"><svg viewBox="0 0 8 8"><img src="data:image/svg+xml;base64,PHN2Zy8+" width="12"></svg>',
		);
		const small = findSmallImages(doc, false);
		expect(small.has('src:data:image/svg+xml;base64,PHN2Zy8+')).toBe(true);
		expect(small.has('viewBox:0 0 8 8')).toBe(true);
		expect(small.size).toBe(2);
	});

	test('removeSmallImages skips base64 placeholders inside picture via local ancestor walk', () => {
		const doc = parseDocument(
			'<picture><source srcset="https://example.com/a.jpg"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></picture>',
		);
		removeSmallImages(doc, new Set(), false);
		expect(doc.querySelectorAll('img')).toHaveLength(1);
	});

	test('cross-DOM tag matching is case-insensitive on tagName', () => {
		// JSDOM reports lower-case tagName while other DOMs may report upper-case;
		// all comparisons must go through toLowerCase().
		expect(source).toMatch(/tagName\.toLowerCase\(\)\s*(?:===|!==)\s*'(?:img|svg|picture)'/);
		expect(source).not.toMatch(/tagName\s*(?:===|!==)\s*'(?:IMG|SVG|PICTURE)'/);
	});

	test('removeSmallImages still removes unresolved base64 placeholders outside picture', () => {
		const doc = parseDocument(
			'<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">',
		);
		removeSmallImages(doc, new Set(), false);
		expect(doc.querySelectorAll('img')).toHaveLength(0);
	});
});
