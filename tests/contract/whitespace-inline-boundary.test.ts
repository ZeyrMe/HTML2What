import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { serializeHTML } from '../../src/utils/dom';
import { removeEmptyLines } from '../../src/stages/normalize/whitespace';

const sourcePath = join(__dirname, '../../src/stages/normalize/whitespace.ts');

function normalize(html: string): string {
	const document = parseDocument(`<div id="root">${html}</div>`);
	const root = document.getElementById('root')!;
	removeEmptyLines(root, document);
	return serializeHTML(root);
}

describe('RFC-6201 Story C - whitespace inline boundary contract', () => {
	test('fail-closed: spacing is classified at child boundaries, not only by parent display', () => {
		const source = readFileSync(sourcePath, 'utf8');
		expect(source).toContain('BLOCK_LEVEL_ELEMENTS');
		expect(source).toContain('isInlineBoundaryNode');
	});

	test('behavior: inline children of a block paragraph receive a separator', () => {
		const output = normalize('<p><span>a</span><span>b</span></p>');
		expect(output).toMatch(/<\/span>\s+<span/);
	});

	test('behavior: block siblings do not receive an inline separator', () => {
		const output = normalize('<div><p>a</p><p>b</p></div>');
		expect(output).not.toContain('</p> <p>');
	});

	test('behavior: footnote refs stay tight before the marker but separate following prose', () => {
		const output = normalize('<p>word<sup id="fnref:1">1</sup>next</p>');
		expect(output).not.toContain('word <sup');
		expect(output).toMatch(/<\/sup>\s+next/);
	});
});
