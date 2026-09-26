import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - collect footnotes local walk', () => {
	test('fail-closed: collectFootnotes avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcollectFootnotes(');
		const end = source.indexOf('\n\t// O\'Reilly / HTMLBook', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('collects Wikidot footnote footer content', () => {
		const document = parseDocument(`<main>
			<div class="footnotes-footer"><div class="footnote-footer" id="footnote-1"><a href="#ref">.</a>Wikidot body.</div></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Wikidot body.');
		expect(main.querySelector('.footnotes-footer')).toBeNull();
	});

	test('collects Hugo definitions and generic list items', () => {
		const document = parseDocument(`<main>
			<div class="footnote-definitions"><div class="footnote-definition"><sup id="note-a"><a href="#ref-a">1</a></sup><div class="footnote-body"><p>Hugo body.</p></div></div></div>
			<div class="footnotes"><ol><li id="note-b">Generic body.</li></ol></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Hugo body.');
		expect(html).toContain('Generic body.');
		expect(main.querySelector('.footnote-definitions')).toBeNull();
		expect(main.querySelector('.footnotes ol')).toBeNull();
	});
});
