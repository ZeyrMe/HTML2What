import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - Word footnote local walk', () => {
	test('fail-closed: Word fallback avoids selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('private tryWordExport');
		const end = source.indexOf('// Google Docs/Sites:', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('standardizes two Word footnotes and removes only their backlinks', () => {
		const document = parseDocument(`<main>
			<p>First claim <sup><a href="#_ftn1">[1]</a></sup>.</p>
			<p>Second claim <sup><a href="#_ftn2">[2]</a></sup>.</p>
			<div class="WordSection1">
				<p><a href="#_ftnref1">1</a> First Word footnote body.</p>
				<p><a href="#_ftnref2">2</a> Second Word footnote body.</p>
			</div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('First Word footnote body.');
		expect(html).toContain('Second Word footnote body.');
		expect(html).toContain('id="fn:1"');
		expect(html).toContain('id="fn:2"');
		expect(main.querySelectorAll('.WordSection1 > p')).toHaveLength(0);
		expect(html).not.toContain('#_ftnref1');
		expect(html).not.toContain('#_ftnref2');
	});
});
