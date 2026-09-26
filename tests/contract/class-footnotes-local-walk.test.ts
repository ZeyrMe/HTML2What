import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - class footnote local walk', () => {
	test('fail-closed: class footnote collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryClassFootnote');
		const end = source.indexOf('// Labeled footnote sections:', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes one class-marked footnote without requiring a matching inline ref', () => {
		const document = parseDocument(`<main>
			<p>Article text remains in the main document.</p>
			<p class="footnote"><sup>7</sup>Class footnote body.</p>
		</main>`);
		const main = document.querySelector('main')!;
		standardizeFootnotes(main);
		const html = serializeHTML(main);
		expect(html).toContain('Class footnote body.');
		expect(main.querySelector('p.footnote')).toBeNull();
		expect(html).toContain('id="fn:1"');
	});
});
