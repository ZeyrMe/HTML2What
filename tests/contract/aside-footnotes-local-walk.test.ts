import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - aside footnotes local walk', () => {
	test('fail-closed: aside footnote collection avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tcollectAsideFootnotes(');
		const end = source.indexOf('\n\t// Hidden aside footnotes linked by data-definition attribute', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('collects direct ordered-list footnotes, preserves order, and removes the aside', () => {
		const document = parseDocument(`<main>
			<aside><ol start="3"><li>First aside note.</li><li>Second aside note.</li></ol></aside>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First aside note.');
		expect(html).toContain('Second aside note.');
		expect(html).toContain('id="fn:3"');
		expect(html).not.toContain('id="fn:4"');
		expect(main.querySelector('aside')).toBeNull();
	});

	test('ignores an ol that is not a direct child of aside', () => {
		const document = parseDocument(`<main>
			<aside><div><ol start="8"><li>Nested non-footnote list.</li></ol></div></aside>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		expect(main.querySelector('aside')).not.toBeNull();
		expect(serializeHTML(main)).toContain('Nested non-footnote list.');
	});
});
