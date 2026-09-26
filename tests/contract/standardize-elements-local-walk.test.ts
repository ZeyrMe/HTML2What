import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { standardizeElements } from '../../src/stages/normalize/elements';

const sourcePath = join(__dirname, '../../src/stages/normalize/elements.ts');

function stripComments(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
}

describe('RFC-6201 Story C - standardize elements local walk', () => {
	test('fail-closed: rule discovery does not use root-wide selector scans', () => {
		const source = stripComments(readFileSync(sourcePath, 'utf8'));
		const start = source.indexOf('export function standardizeElements');
		expect(start).toBeGreaterThanOrEqual(0);
		const body = source.slice(start);
		expect(body).toContain('childNodes');
		expect(body).toContain('.matches(');
		expect(body).not.toMatch(/\.\s*querySelector(All)?\s*\(/);
	});

	test('behavior: root is excluded while descendants are processed in document order', () => {
		const document = parseDocument(
			'<div id="root" role="paragraph">root<div role="paragraph">first</div><div role="paragraph">second</div></div>'
		);
		const root = document.getElementById('root')!;

		standardizeElements(root, document);

		expect(root.tagName.toLowerCase()).toBe('div');
		expect(root.getAttribute('role')).toBe('paragraph');
		expect(Array.from(root.children).filter(child => child.tagName.toLowerCase() === 'p').length).toBe(2);
		expect(Array.from(root.children).filter(child => child.tagName.toLowerCase() === 'div').length).toBe(0);
		expect(root.querySelectorAll('p').length).toBe(2);
		expect(root.textContent).toBe('rootfirstsecond');
	});

	test('behavior: nested role lists remain ordered after local rule discovery', () => {
		const document = parseDocument(
			'<div id="root"><div role="list"><div role="listitem"><div class="label">1)</div><div class="content"><div role="paragraph">one</div></div></div><div role="listitem"><div class="label">2)</div><div class="content"><div role="paragraph">two</div></div></div></div></div>'
		);
		const root = document.getElementById('root')!;

		standardizeElements(root, document);

		const list = root.querySelector('ol');
		expect(list).not.toBeNull();
		expect(Array.from(list!.children).map(item => item.textContent?.trim())).toEqual(['one', 'two']);
		expect(root.querySelectorAll('div[role="list"], div[role="listitem"]').length).toBe(0);
	});
});
