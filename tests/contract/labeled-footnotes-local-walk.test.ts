import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - labeled footnote local walk', () => {
	test('fail-closed: labeled section and heading discovery avoid selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryLabeledSection');
		const end = source.indexOf('// Several definitions packed', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		const loopStart = body.indexOf('for (const container');
		const headingHelper = body.indexOf('const findHeading');
		expect(loopStart).toBeGreaterThan(-1);
		expect(headingHelper).toBeGreaterThan(-1);
		expect(headingHelper).toBeLessThan(loopStart);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes a labeled footnote section with one numbered paragraph', () => {
		const document = parseDocument(`<main>
			<p>Article prose stays here.</p>
			<section class="article-footnotes"><h2>Footnotes</h2><p><sup>3</sup>Labeled section body.</p></section>
		</main>`);
		const main = document.querySelector('main')!;
		standardizeFootnotes(main);
		const html = serializeHTML(main);
		expect(html).toContain('Labeled section body.');
		expect(main.querySelector('section.article-footnotes')).toBeNull();
		expect(html).toContain('id="fn:1"');
	});
});
