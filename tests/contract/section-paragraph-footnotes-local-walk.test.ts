import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - section paragraph footnote local walk', () => {
	test('fail-closed: section paragraph collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private collectSectionParagraphs');
		const end = source.indexOf('// Section definitions as an ordered list', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('collects numbered section paragraphs and folds only following siblings', () => {
		const document = parseDocument(`<main>
			<p>Article body stays outside the footnote section.</p>
			<section class="article-footnotes">
				<h2>Footnotes</h2>
				<div class="definitions">
					<p><sup>1</sup> First section footnote.</p>
					<p>Continuation of first footnote.</p>
					<p><sup>2</sup> Second section footnote.</p>
				</div>
			</section>
			<div class="nested-noise"><p><sup>9</sup> Must not be collected.</p></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First section footnote.');
		expect(html).toContain('Continuation of first footnote.');
		expect(html).toContain('Second section footnote.');
		expect(main.querySelector('#footnotes')?.textContent).not.toContain('Must not be collected.');
		expect(main.querySelector('.nested-noise')).not.toBeNull();
		expect(main.querySelector('.article-footnotes')).toBeNull();
	});
});
