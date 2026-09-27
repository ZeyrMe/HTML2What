import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - standardize footnotes local walk', () => {
	test('fail-closed: standardizeFootnotes uses local traversal for reference matching', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tstandardizeFootnotes(element: Element): void');
		const end = source.indexOf('\n}\n\nexport function standardizeFootnotes', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('matches a remaining fragment reference and emits the canonical ref id', () => {
		const document = parseDocument(`<main>
			<p>See <a href="#note1">[1]</a>.</p>
			<div class="footnotes"><ol><li id="note1">Canonical body.</li></ol></div>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		const html = serializeHTML(main);
		expect(html).toContain('Canonical body.');
		expect(html).toContain('id="fnref:1"');
		expect(html).toContain('href="#fnref:1"');
	});

	test('fail-closed: module has no legacy imports and no executable selector-engine calls', () => {
		const source = readFileSync(sourcePath, 'utf8');
		// No legacy standardize path re-imported into the stage boundary.
		expect(source).not.toMatch(/from\s+'[^']*elements\/standardize/);
		expect(source).not.toMatch(/from\s+'[^']*standardize\./);
		// No executable querySelector/querySelectorAll/closest calls anywhere
		// in the module (comments describing replaced scans are fine).
		const codeWithoutComments = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
		expect(codeWithoutComments).not.toMatch(/\.querySelector(?:All)?\(/);
		expect(codeWithoutComments).not.toMatch(/\.closest\(/);
	});

	test('behavioral contract: cross-source merge, duplicate references, and consumed-source removal', () => {
		const document = parseDocument(`<main>
			<p>First <a href="#note1">[1]</a> then again <a href="#note1">[1]</a>.</p>
			<aside>Hidden aside copy for note 1</aside>
			<div class="footnotes"><ol><li id="note1">Canonical body.</li></ol></div>
		</main>`);
		const main = document.querySelector('main')!;

		const changed = standardizeFootnotes(main);
		expect(changed).toBe(1);

		const html = serializeHTML(main);
		// Duplicate references get distinct canonical ref ids in document order.
		expect(html).toContain('id="fnref:1"');
		expect(html).toContain('id="fnref:1-2"');
		expect(html).toContain('href="#fn:1"');
		// The consumed definition is removed from its original location and
		// re-emitted exactly once inside the standardized container.
		expect(html.match(/Canonical body\./g)).toHaveLength(1);
		expect(html).not.toContain('id="note1"');
		// Only the matched definition becomes a footnote entry — one canonical li.
		expect(main.querySelectorAll('li[id^="fn:"]').length).toBe(1);

		// Pending-removal semantics: the consumed definition is detached from its
		// original container, which is left empty rather than duplicated.
		expect(html).toContain('<div class="footnotes"></div>');
	});
});
