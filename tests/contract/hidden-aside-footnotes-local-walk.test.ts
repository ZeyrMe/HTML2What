import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - hidden aside footnotes local walk', () => {
	test('fail-closed: hidden aside collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcollectHiddenAsideFootnotes(');
		const end = source.indexOf('\n\tstandardizeFootnotes(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('matches a local definition aside, replaces the reference, and removes the definition', () => {
		const document = parseDocument(`<main>
			<p>Text <span data-definition="note-a"><a href="#">*</a></span></p>
			<aside id="note-a"><p>Hidden aside body.</p></aside>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Hidden aside body.');
		expect(html).toContain('id="fnref:1"');
		expect(html).not.toContain('data-definition="note-a"');
		expect(main.querySelector('aside#note-a')).toBeNull();
	});

	test('leaves a reference with no matching local aside untouched', () => {
		const document = parseDocument(`<main>
			<p>Text <span data-definition="missing"><a href="#">*</a></span></p>
		</main><aside id="missing"><p>External body.</p></aside>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		expect(main.querySelector('[data-definition="missing"]')).not.toBeNull();
		expect(document.querySelector('aside#missing')).not.toBeNull();
	});
});
