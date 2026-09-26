import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - create footnote item local walk', () => {
	test('fail-closed: canonical footnote item construction avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcreateFootnoteItem(');
		const end = source.indexOf('\n\tcollectFootnotes(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('preserves empty paragraphs containing media and appends backlink to the last paragraph', () => {
		const document = parseDocument(`<main>
			<p>Text <span data-definition="note"><a href="#">*</a></span></p>
			<aside id="note"><p></p><p><img src="image.png"></p><p>Last paragraph.</p></aside>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const item = main.querySelector('#footnotes li.footnote')!;
		const paragraphs = Array.from(item.querySelectorAll(':scope > p'));
		expect(paragraphs).toHaveLength(2);
		expect(paragraphs[0]?.querySelector('img')).not.toBeNull();
		expect(paragraphs[1]?.querySelector('a.footnote-backref')).not.toBeNull();
		expect(serializeHTML(item)).toContain('Last paragraph.');
	});
});
