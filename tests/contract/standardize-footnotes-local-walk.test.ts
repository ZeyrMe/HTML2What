import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - standardize footnotes local walk', () => {
	test('fail-closed: standardizeFootnotes uses local traversal for reference matching', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tstandardizeFootnotes(element: Element): void');
		const end = source.indexOf('\n}\n\nexport function standardizeFootnotes', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('matches a remaining fragment reference and emits the canonical ref id', () => {
		const document = parseDocument(`<main>
			<p>See <a href="#note1">[1]</a>.</p>
			<div class="footnotes"><ol><li id="note1">Canonical body.</li></ol></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Canonical body.');
		expect(html).toContain('id="fnref:1"');
		expect(html).toContain('href="#fnref:1"');
	});
});
