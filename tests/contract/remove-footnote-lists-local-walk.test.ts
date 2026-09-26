import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/footnotes.ts';

describe('RFC-6201 Story C - remove footnote lists local walk', () => {
	test('fail-closed: footnote-list cleanup uses local childNodes traversal', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('\tprivate removeFootnoteLists(');
		const end = source.indexOf('\n\tstandardizeFootnotes(', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('removes stale descendant footnote containers while preserving the root', () => {
		const document = parseDocument(`<main id="footnotes">
			<section class="footnotes"><ol><p>Stale descendant list.</p></ol></section>
		</main>`);
		const main = document.querySelector('main')!;

		standardizeFootnotes(main);

		expect(main.id).toBe('footnotes');
		expect(serializeHTML(main)).not.toContain('Stale descendant list.');
		expect(main.querySelector('section.footnotes ol')).toBeNull();
	});
});
