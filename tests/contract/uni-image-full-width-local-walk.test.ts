import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { imageRules } from '../../src/stages/normalize/images';

const sourcePath = join(__dirname, '../../src/stages/normalize/images.ts');

function stripComments(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
}

function getRule() {
	const rule = imageRules.find(item => item.selector === 'uni-image-full-width');
	if (!rule?.transform) throw new Error('uni-image-full-width rule is missing');
	return rule;
}

describe('RFC-6201 Story C - uni image local walk', () => {
	test('fail-closed: the uni-image transform does not use selector-engine descendant scans', () => {
		const source = stripComments(readFileSync(sourcePath, 'utf8'));
		const start = source.indexOf("selector: 'uni-image-full-width'");
		const end = source.indexOf("selector: 'img[data-src]", start);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const transform = source.slice(start, end);
		expect(transform).toContain('childNodes');
		expect(transform).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
	});

	test('behavior: nested image and rich-text caption descendants are converted', () => {
		const document = parseDocument(
			'<main><uni-image-full-width alt-text="Fallback">' +
			'<div><section><img src="https://example.com/photo.jpg"></section></div>' +
			'<div><figcaption><div class="rich-text"><section><p>Nested caption text</p></section></div></figcaption></div>' +
			'</uni-image-full-width></main>'
		);
		const source = document.querySelector('uni-image-full-width')!;
		const result = getRule().transform(source, document);

		expect(result.tagName.toLowerCase()).toBe('figure');
		expect(result.querySelector('img')?.getAttribute('src')).toBe('https://example.com/photo.jpg');
		expect(result.querySelector('figcaption')?.textContent?.trim()).toBe('Nested caption text');
	});
});
