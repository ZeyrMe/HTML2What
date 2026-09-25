import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverMediaFamily } from '../../src/stages/recover/media';
import { parseDocument } from '../helpers';

const mediaPath = join(__dirname, '../../src/stages/recover/media.ts');

describe('RFC-6201 Story C - media recovery carrier local traversal contract', () => {
	test('fail-closed: recovery carrier does not use an img selector scan', () => {
		const source = readFileSync(mediaPath, 'utf8');
		expect(source).toContain('function firstDescendantImg');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/element\.querySelector\(\s*['"]img['"]\s*\)/);
	});

	test('uses the first descendant image in the marked carrier subtree', () => {
		const document = parseDocument(
			'<div id="outside"><img alt="outside"></div>' +
			'<div id="root" data-defuddle-media="recovered" ' +
			'data-defuddle-media-src="https://example.test/selected.png">' +
			'<section><img alt="selected"></section><img alt="later"></div>',
		);
		const root = document.getElementById('root')!;

		const stats = recoverMediaFamily(root, document, null);

		expect(stats.resourceInputs).toEqual([
			{ url: 'https://example.test/selected.png', alt: 'selected' },
		]);
	});

	test('returns the carrier itself for a root image and never escapes its subtree', () => {
		const document = parseDocument(
			'<div id="outside"><img alt="outside"></div>' +
			'<img id="root" data-defuddle-media="recovered" ' +
			'data-defuddle-media-src="https://example.test/root.png" alt="root">',
		);
		const root = document.getElementById('root')!;

		const stats = recoverMediaFamily(root, document, null);

		expect(stats.resourceInputs).toEqual([
			{ url: 'https://example.test/root.png', alt: 'root' },
		]);
	});
});
