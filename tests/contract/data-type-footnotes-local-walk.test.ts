import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - HTMLBook footnote local walk', () => {
	test('fail-closed: data-type footnote fallback avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryDataTypeFootnotes');
		const end = source.indexOf('// Generic fallback:', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes an HTMLBook data-type footnote and removes its leading marker', () => {
		const document = parseDocument(`<main>
			<p>Claim <a data-type="noteref" href="chapter.html#ch1fn1">1</a></p>
			<p data-type="footnote" id="ch1fn1"><sup><a href="#marker">1</a></sup>Footnote body.</p>
		</main>`);
		const main = document.querySelector('main')!;
		standardizeFootnotes(main);
		const html = serializeHTML(main);
		expect(html).toContain('Footnote body.');
		expect(html).not.toContain('data-type="footnote"');
		expect(html).toContain('footnote-backref');
	});
});
