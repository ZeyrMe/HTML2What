import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - sidenotes column local walk', () => {
	test('fail-closed: sidenote column collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcollectSidenotesColumn(');
		const end = source.indexOf('\n\t// Footnotes in asides with numbered ordered lists', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('collects a root-scoped sidenotes column and removes only that column', () => {
		const document = parseDocument(`<main>
			<article><p>Article text.</p></article>
			<aside class="sidenotes-column"><div class="sidenote" id="sn-1"><span class="sidenote__id">1</span><span>Column body.</span></div></aside>
		</main><aside class="sidenotes-column"><div class="sidenote" id="outside"><span class="sidenote__id">9</span>Outside body.</div></aside>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Column body.');
		expect(html).not.toContain('Outside body.');
		expect(main.querySelector('.sidenotes-column')).toBeNull();
		expect(document.querySelector('#outside')).not.toBeNull();
	});

	test('finds a direct sibling column through an ancestor wrapper', () => {
		const document = parseDocument(`<main>
			<div class="wrapper"><article><p>Article text.</p></article><aside class="sidenotes-column"><div class="sidenote" id="sn-2"><span class="sidenote__id">2</span>Sibling column body.<a class="sn-backref" href="#x">back</a></div></aside></div>
		</main>`);
		const article = document.querySelector('article')!;

		standardizeFootnotes(article);

		const html = serializeHTML(article);
		expect(html).toContain('Sibling column body.');
		expect(html).not.toContain('sn-backref');
		expect(document.querySelector('.sidenotes-column')).toBeNull();
	});
});
