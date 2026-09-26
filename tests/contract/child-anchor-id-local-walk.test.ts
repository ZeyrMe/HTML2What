import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - child anchor id local walk', () => {
	test('fail-closed: child anchor extraction avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tgetChildAnchorId(');
		const end = source.indexOf('\n\t// Extract the footnote id', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('matches named and id anchors nested inside generic definitions', () => {
		const document = parseDocument(`<main>
			<p>Claim <a href="#note-a">1</a> and claim <a href="#note-b">2</a>.</p>
			<div class="generic-notes">
				<p><span><a name="note-a"></a></span>First anchor-id footnote.</p>
				<p><span><a id="note-b"></a></span>Second anchor-id footnote.</p>
			</div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First anchor-id footnote.');
		expect(html).toContain('Second anchor-id footnote.');
		expect(main.querySelectorAll('#footnotes > ol > li')).toHaveLength(2);
	});
});
