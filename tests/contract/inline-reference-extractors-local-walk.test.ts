import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';

const sourcePath = join(__dirname, '../../src/stages/normalize/footnotes.ts');

function stripComments(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
}

describe('RFC-6201 Story C - inline reference extractor local walk', () => {
	test('fail-closed: inline extractor rules do not query descendant selectors', () => {
		const source = stripComments(readFileSync(sourcePath, 'utf8'));
		const start = source.indexOf('const INLINE_REF_EXTRACTORS');
		const end = source.indexOf('class FootnoteHandler', start);
		expect(start).toBeGreaterThanOrEqual(0);
		expect(end).toBeGreaterThan(start);
		const extractors = source.slice(start, end);
		expect(extractors).toContain('childNodes');
		expect(extractors).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
	});

	test('behavior: nested footnoteref anchors still resolve to the canonical reference', () => {
		const document = parseDocument(
			'<main><p>Intro<sup class="footnoteref"><span><a id="footnoteref-1" href="#footnote-1">1</a></span></sup></p>' +
			'<div class="footnotes"><ol><li id="footnote-1"><p>Body text.</p></li></ol></div></main>'
		);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('<sup id="fnref:1"><a href="#fn:1">1</a></sup>');
		expect(html).toContain('Body text.');
		expect(html).toContain('id="footnotes"');
	});
});
