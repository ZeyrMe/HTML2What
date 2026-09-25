import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { removeHtmlComments, removeOrphanedDividers } from '../../src/stages/normalize/cleanup';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const footnotesPath = join(srcRoot, 'stages/normalize/footnotes.ts');
const cleanupPath = join(srcRoot, 'stages/normalize/cleanup.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize cleanup boundary contract', () => {
	test('fail-closed: normalize/stage.ts no longer defines removeOrphanedDividers', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source, 'normalize/stage.ts still defines the function body').not.toContain(
			'function removeOrphanedDividers'
		);
		expect(source).toContain("from './cleanup'");
	});

	test('fail-closed: footnotes.ts no longer imports from standardize.ts', () => {
		const source = readFileSync(footnotesPath, 'utf8');
		expect(source).not.toContain("from '../../standardize'");
		expect(source).not.toMatch(/from\s+'\.\.\/\.\.\/standardize/);
	});

	test('fail-closed: no normalize-stage module imports standardize.ts', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(join(srcRoot, 'stages/normalize'))) {
			const text = readFileSync(file, 'utf8');
			if (/from\s+'\.\.\/\.\.\/standardize'/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('the cleanup module exports the real function', () => {
		expect(readFileSync(cleanupPath, 'utf8')).toContain(
			'export function removeOrphanedDividers'
		);
		expect(typeof removeOrphanedDividers).toBe('function');
	});

	test('fail-closed: divider cleanup no longer uses the legacy repeated-query loops', () => {
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).not.toContain('while (true)');
		expect(cleanupSource).not.toContain("element.querySelectorAll('hr')");
	});

	test('behavior: leading and trailing <hr> elements are removed', () => {
		const document = parseDocument(
			'<div id="root">\n\t<hr><p>Before</p><hr>  <p>After</p>  <hr>\n</div>'
		);
		const root = document.getElementById('root')!;
		removeOrphanedDividers(root);
		expect(root.querySelectorAll('hr').length).toBe(1);
		const hr = root.querySelector('hr')!;
		expect(hr.previousElementSibling?.tagName).toBe('P');
		expect(hr.nextElementSibling?.tagName).toBe('P');
	});

	test('behavior: consecutive <hr> elements are collapsed to one', () => {
		const document = parseDocument(
			'<div id="root"><p>A</p><hr> <hr>\n<hr><p>B</p></div>'
		);
		const root = document.getElementById('root')!;
		removeOrphanedDividers(root);
		expect(root.querySelectorAll('hr').length).toBe(1);
	});

	test('behavior: middle <hr> with content on both sides is preserved', () => {
		const document = parseDocument('<div id="root"><p>A</p><hr><p>B</p></div>');
		const root = document.getElementById('root')!;
		removeOrphanedDividers(root);
		expect(root.querySelectorAll('hr').length).toBe(1);
		expect(root.innerHTML).toBe('<p>A</p><hr><p>B</p>');
	});

	test('behavior: nested edge dividers are preserved while nested runs collapse', () => {
		const document = parseDocument(
			'<div id="root"><section><hr><p>Nested</p><hr> \n <hr></section><p>After</p></div>'
		);
		const root = document.getElementById('root')!;
		removeOrphanedDividers(root);
		const section = root.querySelector('section')!;
		expect(section.querySelectorAll('hr').length).toBe(2);
		expect(section.innerHTML.trim()).toBe('<hr><p>Nested</p><hr>');
	});

	test('behavior: multiple root-edge divider runs are fully trimmed', () => {
		const document = parseDocument(
			'<div id="root"><hr> <hr> <hr><p>Body</p><hr> <hr></div>'
		);
		const root = document.getElementById('root')!;
		removeOrphanedDividers(root);
		expect(root.innerHTML.trim()).toBe('<p>Body</p>');
	});

	test('fail-closed: normalize/stage.ts no longer defines removeHtmlComments', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source, 'normalize/stage.ts still defines the function body').not.toContain(
			'function removeHtmlComments'
		);
		expect(source).toContain("step('removeHtmlComments'");
	});

	test('fail-closed: comment cleanup no longer uses the legacy TreeWalker algorithm', () => {
		// Ownership alone is insufficient for RFC-6201: the old TreeWalker
		// implementation must be replaced by the stage-native traversal.
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toContain('SHOW_COMMENT');
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).toContain('export function removeHtmlComments');
		expect(cleanupSource).not.toContain('createTreeWalker');
		expect(cleanupSource).not.toContain('SHOW_COMMENT');
		expect(cleanupSource).not.toContain('algorithm itself is unchanged');
	});

	test('behavior: HTML comment nodes are removed, elements preserved', () => {
		const document = parseDocument(
			'<div id="root"><p>A<!-- inline comment --></p><!-- outer --><p>B</p></div>'
		);
		const root = document.getElementById('root')!;
		removeHtmlComments(root);
		expect(root.innerHTML).toBe('<p>A</p><p>B</p>');
	});

	test('behavior: nested comments are all removed in one pass', () => {
		const document = parseDocument(
			'<div id="root"><div><p>1<!-- a --></p><!-- b --></div><!-- c --><p>2</p></div>'
		);
		const root = document.getElementById('root')!;
		removeHtmlComments(root);
		expect(root.innerHTML).toBe('<div><p>1</p></div><p>2</p>');
	});

	test('behavior: standardizeContent still runs both divider passes in order', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).toContain("step('removeOrphanedDividers[1]'");
		expect(standardizeSource).toContain("step('removeOrphanedDividers[2]'");
	});
});
