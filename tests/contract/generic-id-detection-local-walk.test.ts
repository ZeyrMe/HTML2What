import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - generic id detection local walk', () => {
	test('fail-closed: generic id detection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tprivate tryGenericIdDetection(');
		const end = source.indexOf('\n\t// Microsoft Word HTML export', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('keeps generic id definitions in document order and removes the selected container', () => {
		const document = parseDocument(`<main>
			<p>Claim <a href="#note1">1</a> and claim <a href="#note2">2</a>.</p>
			<div class="generic-notes"><p id="note1">First generic footnote.</p><div><p id="note2">Second generic footnote.</p></div></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First generic footnote.');
		expect(html).toContain('Second generic footnote.');
		expect(main.querySelector('.generic-notes')).toBeNull();
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
	});
});
