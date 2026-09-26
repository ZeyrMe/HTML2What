import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - Google Docs footnote local walk', () => {
	test('fail-closed: Google Docs fallback avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryGoogleDocs');
		const end = source.indexOf('// Loose footnotes:', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes two Google Docs footnotes and removes the heading/backlinks', () => {
		const document = parseDocument(`<main>
			<p>Article body without inline Google Docs markers.</p>
			<h2>Footnotes</h2>
			<div class="footnote-wrapper">
				<p id="ftnt1">1 First Google footnote body. <a href="#ftnt_ref1">↩</a></p>
				<p id="ftnt2">2 Second Google footnote body. <a href="#ftnt_ref2">↩</a></p>
			</div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First Google footnote body.');
		expect(html).toContain('Second Google footnote body.');
		expect(html).toContain('id="fn:1"');
		expect(html).toContain('id="fn:2"');
		expect(main.querySelector('h2')).toBeNull();
		expect(main.querySelectorAll('.footnote-wrapper > p')).toHaveLength(0);
		expect(html).not.toContain('#ftnt_ref1');
		expect(html).not.toContain('#ftnt_ref2');
	});
});
