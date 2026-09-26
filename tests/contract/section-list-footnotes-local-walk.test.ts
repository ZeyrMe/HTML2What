import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - section-list footnote local walk', () => {
	test('fail-closed: section list discovery avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private collectSectionList');
		const end = source.indexOf('private trimLeadingWhitespace', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes an ordered-list labeled footnote section', () => {
		const document = parseDocument(`<main>
			<p>Article prose stays here.</p>
			<section class="footnote-list"><h2>References</h2><ol><li id="ref-a">First listed note.</li><li>Second listed note.</li></ol></section>
		</main>`);
		const main = document.querySelector('main')!;
		standardizeFootnotes(main);
		const html = serializeHTML(main);
		expect(html).toContain('First listed note.');
		expect(html).toContain('Second listed note.');
		expect(main.querySelector('section.footnote-list')).toBeNull();
		expect(html).toContain('id="fn:1"');
	});
});
