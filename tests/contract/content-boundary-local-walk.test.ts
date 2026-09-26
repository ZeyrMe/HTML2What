import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { findContentStart } from '../../src/stages/filter/content-boundary';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/filter/content-boundary.ts';

describe('RFC-6201 Story C - content boundary local walk', () => {
	test('fail-closed: title, link, and prose checks avoid selector-engine scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function findTitleElement');
		const end = source.indexOf('export function findContentStart', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
		expect(body).toContain('parentElement');
	});

	test('preserves title anchoring and rejects dialog/script-polluted wrappers', () => {
		const document = parseDocument(`<article>
			<h1>Boundary title</h1>
			<section id="polluted"><div role="dialog">Modal copy with enough words. It should not become prose.</div></section>
			<p id="body">This is the real article paragraph with enough words and sentence punctuation.</p>
		</article>`);
		const main = document.querySelector('article')!;
		expect(findContentStart(main, 'Boundary title')?.id).toBe('body');
	});

	test('preserves closest semantics when the candidate itself is a dialog', () => {
		const document = parseDocument(`<article>
			<section id="self-dialog" role="dialog">Dialog text with enough words and punctuation. It must not be selected.</section>
		</article>`);
		const main = document.querySelector('article')!;
		expect(findContentStart(main, 'Missing')).toBeNull();
	});
});
