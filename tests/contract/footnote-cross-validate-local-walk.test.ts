import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - footnote cross-validation local walk', () => {
	test('fail-closed: cross-validation avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcrossValidate(');
		const end = source.indexOf('\n\tfindLooseFootnoteParagraphs(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('uses body markers to validate trailing numbered footnotes', () => {
		const document = parseDocument(`<main>
			<p>Article claim <sup>1</sup> and another claim <sup>2</sup>.</p>
			<hr>
			<p><sup>1</sup> First loose footnote.</p>
			<p><sup>2</sup> Second loose footnote.</p>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First loose footnote.');
		expect(html).toContain('Second loose footnote.');
		expect(main.querySelector('hr')).toBeNull();
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
	});
});
