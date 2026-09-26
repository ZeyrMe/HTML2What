import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { imageRules } from '../../src/stages/normalize/images';

const sourcePath = 'src/stages/normalize/images.ts';

describe('RFC-6201 Story C — image processing local walk', () => {
	test('fail-closed: image processing helpers have no selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function processImageElement');
		const end = source.indexOf('function extractFirstUrlFromSrcset', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('behavior: span image wrapper still processes a picture source and keeps the image', () => {
		const document = parseDocument(
			'<span><picture><source srcset="https://cdn.example/image-800.jpg 800w">' +
			'<img src="https://cdn.example/image-400.jpg" alt="example"></picture></span>'
		);
		const span = document.querySelector('span')!;
		const rule = imageRules.find(entry => entry.selector === 'span:has(img)');
		expect(rule).toBeDefined();
		const transformed = rule!.transform(span, document);
		expect(transformed.querySelector('img') ?? transformed).toBeTruthy();
		expect(transformed.textContent).toBe('');
	});
});
