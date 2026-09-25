import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverMediaFamily } from '../../src/stages/recover/media';
import { parseDocument } from '../helpers';

const mediaPath = join(__dirname, '../../src/stages/recover/media.ts');

describe('RFC-6201 Story C - media recover local traversal contract', () => {
	test('fail-closed: media recovery uses local traversal for scans and guards', () => {
		const source = readFileSync(mediaPath, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(source).toMatch(/function\s+collectDescendantElements/);
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelectorAll\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
		expect(source).not.toMatch(/\.\s*getElementsByTagName\s*\(/);
	});

	test('preserves legacy root exclusion for media element standardization', () => {
		const document = parseDocument('<video src="https://example.test/root.mp4"></video>');
		const root = document.querySelector('video')!;
		recoverMediaFamily(root, document, 'https://example.test/page');
		expect(root.hasAttribute('controls')).toBe(false);
	});

	test('walks nested descendants in document order before mutating them', () => {
		const document = parseDocument(
			'<div id="root"><section><video id="first"></video></section>' +
			'<div><lite-youtube videoid="second"></lite-youtube></div>' +
			'<video id="last"></video></div>',
		);
		const root = document.getElementById('root')!;
		const stats = recoverMediaFamily(root, document, null);

		expect(root.querySelector('#first')!.hasAttribute('controls')).toBe(true);
		expect(root.querySelector('#last')!.hasAttribute('controls')).toBe(true);
		expect(root.querySelector('lite-youtube')).toBeNull();
		expect(root.querySelector('iframe')!.getAttribute('src')).toBe(
			'https://www.youtube.com/embed/second',
		);
		expect(stats.processedCount).toBeGreaterThanOrEqual(3);
	});

	test('retains template and noscript ownership guards', () => {
		const source = readFileSync(mediaPath, 'utf8');
		expect(source).toContain('candidate.tagName.toLowerCase() !== \'noscript\'');
		expect(source).toContain('isInsideTemplate(candidate)');
		expect(source).toContain('isInsideNoscript(candidate)');
	});
});
