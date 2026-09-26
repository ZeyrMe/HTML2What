import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { serializeHTML } from '../../src/utils/dom';
import { flattenWrapperElements } from '../../src/stages/normalize/flatten';
import { parseDocument } from '../helpers';

const sourcePath = 'src/stages/normalize/flatten.ts';

describe('RFC-6201 Story C — flatten callout ancestor local walk', () => {
	test('fail-closed: shouldPreserveElement callout check avoids selector-engine ancestor scans', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('const shouldPreserveElement');
		const end = source.indexOf('const isWrapperElement', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toContain('.closest(');
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).toContain('hasCalloutAncestorWithinRoot(el, element)');
		expect(source).not.toContain('.closest(');
		expect(source).toContain('hasAttribute');
		expect(source).toContain('parentElement');
	});

	test('self-inclusive: an element carrying data-callout is preserved', () => {
		const document = parseDocument(
			`<main><div data-callout="note"><h3>Title</h3><p>Self callout.</p></div></main>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		const callout = main.querySelector('[data-callout]');
		expect(callout).not.toBeNull();
		expect(serializeHTML(main)).toContain('Self callout.');
	});

	test('attribute presence: an empty data-callout attribute still preserves', () => {
		const document = parseDocument(
			`<main><div data-callout=""><h3>Title</h3><p>Empty callout.</p></div></main>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		expect(main.querySelector('[data-callout]')).not.toBeNull();
		expect(serializeHTML(main)).toContain('Empty callout.');
	});

	test('ancestor: a wrapper inside a callout ancestor is preserved', () => {
		const document = parseDocument(
			`<main><div data-callout="tip"><div class="outer-wrapper"><h3>Title</h3><p>Inside callout.</p></div></div></main>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		expect(main.querySelector('[data-callout]')).not.toBeNull();
		expect(main.querySelector('.outer-wrapper')).not.toBeNull();
		expect(serializeHTML(main)).toContain('Inside callout.');
	});

	test('nested wrappers: deep wrappers under a callout are preserved', () => {
		const document = parseDocument(
			`<main><div data-callout="note"><div class="wrapper"><div class="inner-wrapper"><h3>Title</h3><p>Nested.</p></div></div></div></main>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		expect(main.querySelector('.wrapper')).not.toBeNull();
		expect(main.querySelector('.inner-wrapper')).not.toBeNull();
		expect(serializeHTML(main)).toContain('Nested.');
	});

	test('non-callout: a plain wrapper outside any callout is flattened', () => {
		const document = parseDocument(
			`<main><div class="outer-wrapper"><h3>Title</h3><p>Plain.</p></div></main>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		expect(main.querySelector('.outer-wrapper')).toBeNull();
		expect(serializeHTML(main)).toContain('Plain.');
	});

	test('above-root: a callout ancestor outside the flatten root does not preserve wrappers', () => {
		const document = parseDocument(
			`<div data-callout="outer"><main><div class="outer-wrapper"><h3>Title</h3><p>Above root.</p></div></main></div>`
		);
		const main = document.querySelector('main')!;

		flattenWrapperElements(main, document);

		expect(main.querySelector('.outer-wrapper')).toBeNull();
		expect(serializeHTML(main)).toContain('Above root.');
	});

	test('detached root: callout ancestor semantics hold for a detached tree', () => {
		const document = parseDocument(
			`<main><div data-callout="note"><div class="outer-wrapper"><h3>Title</h3><p>Detached.</p></div></div></main>`
		);
		const main = document.querySelector('main')!;
		main.remove();

		flattenWrapperElements(main, document);

		expect(main.querySelector('[data-callout]')).not.toBeNull();
		expect(main.querySelector('.outer-wrapper')).not.toBeNull();
		expect(serializeHTML(main)).toContain('Detached.');
	});
});
