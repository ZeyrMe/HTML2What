import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - remove backrefs local walk', () => {
	test('fail-closed: backref removal avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tremoveBackrefs(');
		const end = source.indexOf('\n\tgetChildAnchorId(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('removes cite and class backrefs while keeping footnote prose', () => {
		const document = parseDocument(`<main>
			<p>Body <a href="#one">1</a> and <a href="#two">2</a>.</p>
			<hr>
			<div class="packed-footnotes">
				<a name="one"><sup>1</sup></a> First body <sup><a href="#cite_ref-one">3.0</a></sup><br><br>
				<a name="two"><sup>2</sup></a> Second body <a class="footnote-backref" href="#fnref-two">↩</a>
			</div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First body');
		expect(html).toContain('Second body');
		expect(html).not.toContain('cite_ref-one');
		expect(html).not.toContain('href="#fnref-two"');
		expect(html).toContain('class="footnote-backref"');
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
	});
});
