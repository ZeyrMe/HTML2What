import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - extract list item local walk', () => {
	test('fail-closed: generic list-item extraction avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private extractListItemIdAndContent');
		const end = source.indexOf('\n\tfindMatchingFootnoteElements(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('extracts citation ids and nested citation content in list order', () => {
		const document = parseDocument(`<main>
			<ol class="references">
				<li><div class="citations" id="RFirst"><div><div class="citation-content">First citation body.</div></div></div></li>
				<li><div class="citations" id="RSecond"><div class="citation-content">Second citation body.</div></div></li>
			</ol>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First citation body.');
		expect(html).toContain('Second citation body.');
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
	});
});
