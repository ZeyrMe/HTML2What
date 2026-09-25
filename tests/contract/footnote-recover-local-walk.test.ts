import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverFootnoteFamily } from '../../src/stages/recover/footnotes';
import { parseDocument } from '../helpers';

const footnotePath = join(__dirname, '../../src/stages/recover/footnotes.ts');

describe('RFC-6201 Story C - footnote recover local traversal contract', () => {
	test('fail-closed: outer footnote cleanup and adoption use local descendant walks', () => {
		const source = readFileSync(footnotePath, 'utf8');
		expect(source).toContain('function collectDescendantElements');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
	});

	test('removes nested LaTeXML note marks and unwraps only tagged references', () => {
		const document = parseDocument(
			'<main><section><span class="ltx_note_outer">hidden mark</span>' +
			'<a class="ltx_ref" href="#one"><span class="ltx_text ltx_ref_tag">[1]</span></a>' +
			'<a class="ltx_ref" href="#two">plain</a></section></main>',
		);
		const root = document.querySelector('main')!;
		const first = recoverFootnoteFamily(root, document);
		const second = recoverFootnoteFamily(root, document);

		expect(first.processedCount).toBeGreaterThanOrEqual(2);
		expect(root.querySelector('.ltx_note_outer')).toBeNull();
		expect(root.querySelector('a.ltx_ref[href="#one"]')).toBeNull();
		expect(root.querySelector('a.ltx_ref[href="#two"]')).not.toBeNull();
		expect(second.processedCount).toBe(0);
	});
});
