import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { normalizeSpaces } from '../../src/stages/normalize/whitespace';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const whitespacePath = join(srcRoot, 'stages/normalize/whitespace.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize whitespace boundary contract', () => {
	test('fail-closed: the legacy standardizeSpaces name is absent from production src', () => {
		// The old standardize-* name and its legacy ownership trace must not
		// survive anywhere under production src after the canonical rename.
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8');
			if (text.includes('standardizeSpaces')) offenders.push(file);
		}
		expect(offenders, `legacy standardizeSpaces name found in: ${offenders.join(', ')}`).toEqual([]);
	});

	test('fail-closed: normalize/stage.ts no longer defines normalizeSpaces inline', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source, 'normalize/stage.ts still defines the function body').not.toContain(
			'function normalizeSpaces'
		);
		expect(source).toContain("from './whitespace'");
	});

	test('fail-closed: the nbsp-replacement body is only owned by the whitespace module', () => {
		// The recursive text-node pass is the algorithm body; make sure it did
		// not stay behind in the pipeline in any form.
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toContain(/\\xA0/g.source);
		expect(readFileSync(whitespacePath, 'utf8')).toContain(
			'export function normalizeSpaces'
		);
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

	test('the whitespace module exports the real function', () => {
		expect(typeof normalizeSpaces).toBe('function');
	});

	test('behavior: normalizeContent still runs the step in the same position', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).toContain("step('normalizeSpaces'");
		// Immediately after drop caps, before comment cleanup — unchanged ordering.
		const dropCaps = standardizeSource.indexOf("step('standardizeDropCaps'");
		const spaces = standardizeSource.indexOf("step('normalizeSpaces'");
		const comments = standardizeSource.indexOf("step('removeHtmlComments'");
		expect(dropCaps).toBeGreaterThan(-1);
		expect(spaces).toBeGreaterThan(dropCaps);
		expect(comments).toBeGreaterThan(spaces);
	});

	test('behavior: non-breaking spaces are replaced with regular spaces', () => {
		const document = parseDocument('<div id="root"><p>foo&nbsp;bar&nbsp;baz</p></div>');
		const root = document.getElementById('root')!;
		normalizeSpaces(root);
		expect(root.querySelector('p')!.textContent).toBe('foo bar baz');
	});

	test('behavior: pre and code subtrees are skipped', () => {
		const document = parseDocument(
			'<div id="root"><p>a&nbsp;b</p><pre>x&nbsp;\n  y</pre><code>c&nbsp;d</code></div>'
		);
		const root = document.getElementById('root')!;
		normalizeSpaces(root);
		expect(root.querySelector('p')!.textContent).toBe('a b');
		expect(root.querySelector('pre')!.textContent).toContain('\u00A0');
		expect(root.querySelector('code')!.textContent).toBe('c\u00A0d');
	});

	test('behavior: text inside SVG subtrees is skipped', () => {
		const document = parseDocument(
			'<div id="root"><p>a&nbsp;b</p><svg><text>t&nbsp;u</text></svg></div>'
		);
		const root = document.getElementById('root')!;
		normalizeSpaces(root);
		expect(root.querySelector('p')!.textContent).toBe('a b');
		expect(root.querySelector('text')!.textContent).toBe('t\u00A0u');
	});

	test('behavior: nested text nodes are processed recursively', () => {
		const document = parseDocument(
			'<div id="root"><div><span>x&nbsp;</span><span><em>y&nbsp;z</em></span>tail&nbsp;</div></div>'
		);
		const root = document.getElementById('root')!;
		normalizeSpaces(root);
		expect(root.querySelector('span')!.textContent).toBe('x ');
		expect(root.querySelector('em')!.textContent).toBe('y z');
		expect(root.textContent).not.toContain('\u00A0');
	});
});
