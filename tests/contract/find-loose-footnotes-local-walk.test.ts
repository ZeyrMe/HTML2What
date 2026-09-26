import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - loose footnote local walk', () => {
	test('fail-closed: loose footnote discovery avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tfindLooseFootnoteParagraphs(');
		const end = source.indexOf('\n\tisBackrefLink(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('keeps loose trailing paragraph discovery scoped to the supplied root', () => {
		const document = parseDocument(`<main>
			<p>Article claim <sup>1</sup> and another claim <sup>2</sup>.</p>
			<hr>
			<p><sup>1</sup> First loose footnote.</p>
			<p><sup>2</sup> Second loose footnote.</p>
		</main>
		<section><p><sup>8</sup> Outside root must remain.</p></section>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First loose footnote.');
		expect(html).toContain('Second loose footnote.');
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
		expect(document.querySelector('section')?.textContent).toContain('Outside root must remain.');
	});
});
