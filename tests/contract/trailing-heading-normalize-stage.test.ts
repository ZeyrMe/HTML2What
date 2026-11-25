import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { parseDocument } from '../helpers';
import { removeTrailingHeadings } from '../../src/stages/normalize/headings';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const headingsPath = join(srcRoot, 'stages/normalize/headings.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize trailing-heading boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: normalize/stage.ts no longer defines removeTrailingHeadings', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source, 'normalize/stage.ts still defines the function body').not.toContain(
			'function removeTrailingHeadings'
		);
		expect(source).toContain("from './headings'");
	});

	test('fail-closed: the trailing-heading body is only owned by the headings module', () => {
		// The sibling-walk + parent recursion is the algorithm body; make sure
		// it did not stay behind in the pipeline in any form.
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toContain('hasContentAfter');
		expect(standardizeSource).not.toContain('Removed trailing headings');
		expect(readFileSync(headingsPath, 'utf8')).toContain(
			'export function removeTrailingHeadings'
		);
	});

	test('fail-closed: trailing headings use local descendant collection instead of a root selector scan', () => {
		const source = readFileSync(headingsPath, 'utf8');
		expect(source).not.toContain("querySelectorAll('h1, h2, h3, h4, h5, h6')");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+collect|const\s+collect/);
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

	test('the headings module exports the real function', () => {
		expect(typeof removeTrailingHeadings).toBe('function');
	});

	test('behavior: normalizeContent runs one unconditional trailing-heading step', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		const occurrences = standardizeSource.match(
			/step\('removeTrailingHeadings', \(\) => removeTrailingHeadings\(element, debug\)\)/g
		);
		expect(occurrences?.length).toBe(1);
		// Non-debug branch: after removeEmptyElements, before removeOrphanedDividers[1].
		const empty = standardizeSource.indexOf("step('removeEmptyElements'");
		const trailing = standardizeSource.indexOf("step('removeTrailingHeadings'");
		const dividers1 = standardizeSource.indexOf("step('removeOrphanedDividers[1]'");
		expect(trailing).toBeGreaterThan(empty);
		expect(dividers1).toBeGreaterThan(trailing);
	});

	test('behavior: trailing headings at the end of the body are removed', () => {
		const document = parseDocument(
			'<div id="root"><p>Body</p><h2>Section</h2><h3>Sub</h3></div>'
		);
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.querySelectorAll('h2, h3').length).toBe(0);
		expect(root.querySelector('p')!.textContent).toBe('Body');
	});

	test('behavior: the injected root heading itself is preserved', () => {
		const document = parseDocument('<h2 id="root">Root heading</h2>');
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.isConnected).toBe(true);
		expect(root.tagName.toLowerCase()).toBe('h2');
	});

	test('behavior: stops at the first heading followed by meaningful content', () => {
		const document = parseDocument(
			'<div id="root"><h2>Keep</h2><p>Body</p><h3>Trailing</h3></div>'
		);
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.querySelector('h2')!.textContent).toBe('Keep');
		expect(root.querySelector('h3')).toBeNull();
	});

	test('behavior: nested parent content is consulted when the heading level is empty', () => {
		// The trailing h3 has no siblings, but content follows its wrapping
		// parent div, so the heading must be kept.
		const document = parseDocument(
			'<div id="root"><div><h3>Nested trailing</h3></div><p>After the wrapper</p></div>'
		);
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.querySelector('h3')!.textContent).toBe('Nested trailing');
	});

	test('behavior: whitespace-only siblings do not count as content', () => {
		const document = parseDocument(
			'<div id="root"><p>Body</p><h3>Trailing</h3>   \n\t </div>'
		);
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.querySelector('h3')).toBeNull();
	});

	test.each([
		'<img src="diagram.png">',
		'<figure><picture><img src="diagram.png"></picture></figure>',
		'<video src="lesson.mp4"></video>',
		'<audio src="lesson.mp3"></audio>',
		'<svg><path d="M0 0L1 1"></path></svg>',
		'<math><mi>x</mi></math>',
	])('behavior: non-text content preserves its section heading: %s', content => {
		const document = parseDocument(`<div id="root"><h2>Diagram section</h2><div>${content}</div><h3>Empty tail</h3></div>`);
		const root = document.getElementById('root')!;
		removeTrailingHeadings(root);
		expect(root.querySelector('h2')?.textContent).toBe('Diagram section');
		expect(root.querySelector('h3')).toBeNull();
	});

	test('debug: removal logs the count only when debug is true and something was removed', () => {
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const doc = parseDocument('<div id="root"><p>Body</p><h2>Tail</h2></div>');
		removeTrailingHeadings(doc.getElementById('root')!, true);
		expect(logSpy).toHaveBeenCalledTimes(1);
		expect(logSpy).toHaveBeenCalledWith('html2md:', 'Removed trailing headings:', 1);

		logSpy.mockClear();
		const quiet = parseDocument('<div id="root"><p>Body</p><h2>Keep</h2><p>More</p></div>');
		removeTrailingHeadings(quiet.getElementById('root')!, true);
		expect(logSpy).not.toHaveBeenCalled();

		logSpy.mockClear();
		const disabled = parseDocument('<div id="root"><p>Body</p><h2>Tail</h2></div>');
		removeTrailingHeadings(disabled.getElementById('root')!, false);
		expect(disabled.getElementById('root')!.querySelector('h2')).toBeNull();
		expect(logSpy).not.toHaveBeenCalled();
	});
});
