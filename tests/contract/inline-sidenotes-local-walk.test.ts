import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - inline sidenote local walk', () => {
	test('fail-closed: inline and Org Mode sidenote collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcollectInlineSidenotes(');
		const end = source.indexOf('\n\t// Sidenotes rendered in a separate column', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('collects an inline footnote container and replaces it with a reference', () => {
		const document = parseDocument(`<main>
			<p>Article text <span class="footnote-container"><span class="footnote"><sup>1</sup>Inline sidenote body.</span></span></p>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Inline sidenote body.');
		expect(html).toContain('id="fnref:1"');
		expect(main.querySelector('.footnote-container')).toBeNull();
	});

	test('collects Org Mode label/sidenote pairs and removes duplicate footdefs', () => {
		const document = parseDocument(`<main>
			<p>Article text <label class="footref">1</label><input class="footref-toggle"><span class="sidenote"><sup>1</sup>Org sidenote body.</span></p>
			<footer><div class="footdef">Duplicate sidenote definition.</div></footer>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Org sidenote body.');
		expect(html).not.toContain('Duplicate sidenote definition.');
		expect(main.querySelector('label.footref')).toBeNull();
		expect(main.querySelector('footer')).toBeNull();
	});
});
