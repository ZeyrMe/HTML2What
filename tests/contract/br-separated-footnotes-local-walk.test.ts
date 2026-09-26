import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - BR-separated footnote local walk', () => {
	test('fail-closed: BR-separated fallback avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryBrSeparatedFootnotes');
		const end = source.indexOf('// Child nodes grouped into runs', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes two linked named-anchor segments while ignoring a separate root', () => {
		const document = parseDocument(`<main>
			<p>Body claim <a href="#one">1</a> and <a href="#two">2</a>.</p>
			<section id="unrelated"><p><a href="#one">1</a> unrelated link</p></section>
			<hr>
			<div class="packed-footnotes">
				<a name="one"><sup>1</sup></a> First packed footnote body. <br><br>
				<a name="two"><sup>2</sup></a> Second packed footnote body.
			</div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First packed footnote body.');
		expect(html).toContain('Second packed footnote body.');
		expect(html).toContain('id="fn:1"');
		expect(html).toContain('id="fn:2"');
		expect(main.querySelector('.packed-footnotes')).toBeNull();
		expect(main.querySelector('hr')).toBeNull();
	});
});
