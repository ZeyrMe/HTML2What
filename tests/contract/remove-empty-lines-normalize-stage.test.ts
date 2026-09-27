import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { serializeHTML } from '../../src/utils/dom';
import { removeEmptyLines } from '../../src/stages/normalize/whitespace';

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

function normalize(html: string): string {
	const document = parseDocument(`<div id="root">${html}</div>`);
	const root = document.getElementById('root')!;
	removeEmptyLines(root, document, false);
	return serializeHTML(root);
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 Story C — removeEmptyLines normalize boundary contract', () => {
	test('fail-closed: normalize/stage.ts no longer defines removeEmptyLines or its helpers', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source, 'normalize/stage.ts still defines the function body').not.toContain(
			'function removeEmptyLines'
		);
		expect(source).not.toContain('function moveWhitespaceOutside');
		expect(source).not.toContain('function isFootnoteRef');
		expect(source).not.toContain('function isTightInline');
		expect(source).not.toContain('TIGHT_INLINE');
		expect(source).toContain("from './whitespace'");
	});

	test('fail-closed: helpers stay private to the whitespace module', () => {
		const moduleText = readFileSync(whitespacePath, 'utf8');
		expect(moduleText).toContain('function moveWhitespaceOutside');
		expect(moduleText).toContain('function isFootnoteRef');
		expect(moduleText).toContain('function isTightInline');
		// Only removeEmptyLines and normalizeSpaces cross the module boundary.
		expect((moduleText.match(/^export function/gm) || []).length).toBe(2);
	});

	test('fail-closed: no normalize-stage module imports standardize.ts (zero reverse imports)', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(join(srcRoot, 'stages/normalize'))) {
			const text = readFileSync(file, 'utf8');
			if (/from\s+'\.\.\/\.\.\/standardize'/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: pipeline calls the migrated function with an explicit debug flag', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain('removeEmptyLines(element, doc, debug)');
	});

	test('fail-closed: the whitespace module depends only on constants and DOM-safe utils', () => {
		// No extraction session, stage adapter/dispatch, selector engine, or
		// public facade may leak into the whitespace family.
		const source = readFileSync(whitespacePath, 'utf8');
		const imports = Array.from(source.matchAll(/from\s+'([^']+)'/g), (m) => m[1] as string);
		expect(imports.length).toBeGreaterThan(0);
		for (const spec of imports) {
			expect(spec.startsWith('.') && !spec.startsWith('./')).toBe(true);
			expect(spec).not.toMatch(/application|session|dispatch|selector|ports|pipeline|facade|public/);
		}
	});

	test('behavior: block-adjacent children never receive an inserted inline separator', () => {
		// div > p + p are block boundaries — no space text node may be inserted
		// between them, while inline children in the same parent still do.
		const out = normalize('<div><p>a</p><p>b</p></div>');
		expect(out).toContain('<p>a</p><p>b</p>');
	});

	test('behavior: inline children inside a block parent still get a separator', () => {
		const out = normalize('<p><span>a</span><span>b</span></p>');
		expect(out).toMatch(/a <\/?span|<\/span> /);
	});

	test('behavior: call order — removeEmptyTextNodes runs before cleanupEmptyElements', () => {
		const moduleText = readFileSync(whitespacePath, 'utf8');
		const first = moduleText.indexOf('removeEmptyTextNodes(element)');
		const second = moduleText.indexOf('cleanupEmptyElements(element)');
		expect(first).toBeGreaterThan(-1);
		expect(second).toBeGreaterThan(first);
	});

	test('behavior: standardizeContent keeps the step in the same position', () => {
		const source = readFileSync(standardizePath, 'utf8');
		const br = source.indexOf("step('stripExtraBrElements'");
		const emptyLines = source.indexOf("step('removeEmptyLines'");
		expect(br).toBeGreaterThan(-1);
		expect(emptyLines).toBeGreaterThan(br);
	});

	test('behavior: pre and code subtrees are skipped', () => {
		const out = normalize('<p>foo</p><pre>\n\n  x  </pre><code>\n\n  y  </code>');
		expect(out).toContain('<pre>');
		expect(out).toContain('\n\n');
	});

	test('behavior: empty and zero-width-only text nodes are removed', () => {
		const out = normalize('<p>foo\u200Bbar</p>');
		expect(out).not.toContain('\u200B');
	});

	test('behavior: newlines and repeated spaces collapse inside text nodes', () => {
		const out = normalize('<p>a\n\nb\t\tc   d</p>');
		expect(out).toContain('a b c d');
		expect(out).not.toMatch(/a\s{2,}b/);
	});

	test('behavior: spaces before punctuation are removed', () => {
		const out = normalize('<p>word , next .</p>');
		expect(out).not.toContain(' ,');
		expect(out).toContain('word,');
	});

	test('behavior: whitespace-only boundaries of block elements are trimmed', () => {
		const out = normalize('<p>  \n\tword  \n\t</p>');
		expect(out).toContain('word');
		expect(out).not.toMatch(/>\s{2,}</);
	});

	test('behavior: leading/trailing spaces move outside inline elements', () => {
		const out = normalize('<p>a <em> b </em> c</p>');
		// The trimmed space inside <em> is moved out as an explicit separator.
		expect(out).toMatch(/<\/em> c/);
		expect(out).not.toContain('<em> b </em>');
	});

	test('behavior: a space is inserted between adjacent inline elements', () => {
		const out = normalize('<p><span>a</span><span>b</span></p>');
		expect(out).toMatch(/a <\/span>|<\/span> |>\s<|<\/span> <span/);
	});

	test('behavior: tight inline elements (sub/sup/code) never get an inserted separator', () => {
		const out = normalize('<p>H<sub>2</sub>O<code>x</code></p>');
		expect(out).not.toContain('H<sub> 2');
		expect(out).not.toContain('O <code>');
	});

	test('behavior: footnote refs hug the preceding word, prose after them keeps a separator', () => {
		const out = normalize('<p>word<sup id="fnref:1">1</sup>next</p>');
		expect(out).not.toContain('word <sup');
		expect(out).toMatch(/1<\/sup> |\/ sup>\s|1<\/sup>\s|<sup id="fnref:1">1<\/sup> next/);
	});

	test('behavior: punctuation around the boundary suppresses the inserted space', () => {
		const out = normalize('<p><span>word</span><span>,next</span></p>');
		expect(out).not.toContain(' ,next');
	});

	test('behavior: debug logging is gated on the explicit debug parameter', () => {
		const document = parseDocument('<div id="root"><p>foo</p></div>');
		const root = document.getElementById('root')!;
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

		removeEmptyLines(root, document, false);
		expect(spy).not.toHaveBeenCalled();

		removeEmptyLines(root, document, true);
		expect(spy).toHaveBeenCalled();
		const call = spy.mock.calls.find((args) => args.includes('Removed empty lines:'));
		expect(call).toBeDefined();
	});
});
