import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { unwrapLayoutTables } from '../../src/stages/normalize/tables';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const tablesPath = join(srcRoot, 'stages/normalize/tables.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize layout-table unwrap boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the tables module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function unwrapLayoutTables'
		);
		expect(standardizeSource).not.toContain("'thead, tfoot, th, caption'");
		expect(standardizeSource).toContain(
			"import { unwrapLayoutTables, standardizeTables } from './tables'"
		);
		const tablesSource = readFileSync(tablesPath, 'utf8');
		expect(tablesSource).toContain('export function unwrapLayoutTables');
		// canonical structure-hint exclusion set (not a legacy comment artifact)
		expect(tablesSource).toContain(
			"new Set(['thead', 'tfoot', 'th', 'caption'])"
		);
	});

	test('fail-closed: the tables module performs no selector-based scans (no legacy dispatch dependency)', () => {
		const tablesSource = readFileSync(tablesPath, 'utf8');
		expect(tablesSource).not.toMatch(/\.\s*querySelector(?:All)?\s*\(/);
		expect(tablesSource).not.toMatch(/from\s+'\.\.[^']*standardize'/);
		// no legacy 'unchanged/left for later' residual on the layout-table unwrap
		expect(tablesSource).not.toMatch(/unwrap[\s\S]{0,80}left for later/i);
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const unwrapLayoutTables\s*=/);
		expect(standardizeSource).not.toContain('unwrapLayoutTables = unwrapLayoutTables');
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

	test('fail-closed: standardizeContent passes debug explicitly, step name and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('unwrapLayoutTables', () => unwrapLayoutTables(element, debug));"
		);
		// non-debug branch: after convertBlockSpans, before flattenWrapperElements[1]
		const blockSpansIdx = source.indexOf("step('convertBlockSpans'");
		const layoutTablesIdx = source.indexOf("step('unwrapLayoutTables'");
		const flattenIdx = source.indexOf("step('flattenWrapperElements[1]'");
		expect(blockSpansIdx).toBeGreaterThan(-1);
		expect(layoutTablesIdx).toBeGreaterThan(blockSpansIdx);
		expect(flattenIdx).toBeGreaterThan(layoutTablesIdx);
		// exactly one step call site (the non-debug branch only)
		expect(source.indexOf("step('unwrapLayoutTables'", layoutTablesIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof unwrapLayoutTables).toBe('function');
	});

	test('behavior: layout table with a single non-empty cell holding one block child is unwrapped', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td></td><td><p>content</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		unwrapLayoutTables(root);
		expect(root.querySelector('table')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('content');
	});

	test('behavior: supplied root itself is excluded from layout-table traversal', () => {
		const document = parseDocument(
			'<div id="outer"><table id="target"><tr><td><p>content</p></td></tr></table>' +
			'<table id="sibling"><tr><td><p>sibling</p></td></tr></table></div>'
		);
		const target = document.getElementById('target')!;
		unwrapLayoutTables(target);
		expect(document.getElementById('target')).not.toBeNull();
		expect(document.getElementById('sibling')).not.toBeNull();

		const wrapper = document.createElement('div');
		wrapper.innerHTML = '<table><tr><td><p>content</p></td></tr></table>';
		unwrapLayoutTables(wrapper);
		expect(wrapper.querySelector('table')).toBeNull();
		expect(wrapper.querySelector('p')?.textContent).toBe('content');
	});

	test('behavior: layout table without tbody (direct rows) is also unwrapped', () => {
		const document = parseDocument(
			'<div id="root"><table><tbody><tr><td><blockquote>q</blockquote></td></tr></tbody></table></div>'
		);
		const root = document.getElementById('root')!;
		unwrapLayoutTables(root);
		expect(root.querySelector('table')).toBeNull();
		expect(root.querySelector('blockquote')!.textContent).toBe('q');
	});

	test('behavior: data tables with thead/tfoot/th/caption are preserved', () => {
		for (const hint of ['thead', 'tfoot', 'th', 'caption']) {
			const inner =
				hint === 'th'
					? '<tr><th>h</th></tr><tr><td><p>content</p></td></tr>'
					: hint === 'caption'
						? `<${hint}>c</${hint}><tr><td><p>content</p></td></tr>`
						: `<${hint}><tr><td><p>content</p></td></tr></${hint}>`;
			const document = parseDocument(`<div id="root"><table>${inner}</table></div>`);
			const root = document.getElementById('root')!;
			unwrapLayoutTables(root);
			expect(root.querySelector('table'), `table with <${hint}> must be preserved`).not.toBeNull();
			expect(root.querySelector('p')).not.toBeNull();
		}
	});

	test('behavior: tables with multiple non-empty cells are preserved', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td><p>a</p></td><td><p>b</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		unwrapLayoutTables(root);
		expect(root.querySelector('table')).not.toBeNull();
		expect(root.querySelectorAll('td')).toHaveLength(2);
	});

	test('behavior: single non-empty cell with an inline-only or multi-child body is preserved', () => {
		const inlineDoc = parseDocument(
			'<div id="root"><table><tr><td><em>only inline</em></td></tr></table></div>'
		);
		unwrapLayoutTables(inlineDoc.getElementById('root')!);
		expect(inlineDoc.querySelector('table')).not.toBeNull();

		const multiDoc = parseDocument(
			'<div id="root"><table><tr><td><p>a</p><p>b</p></td></tr></table></div>'
		);
		unwrapLayoutTables(multiDoc.getElementById('root')!);
		expect(multiDoc.querySelector('table')).not.toBeNull();
	});

	test('behavior: nested tables only count direct cells', () => {
		// The outer table has one direct non-empty cell, but that cell's block
		// child contains a nested table; the nested table's cells must not be
		// attributed to the outer table when the outer table is evaluated.
		const document = parseDocument(
			'<div id="root"><table><tr><td><div><table><tr><td><p>inner</p></td><td><p>b</p></td></tr></table></div></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		unwrapLayoutTables(root);
		// outer table unwrapped to its single block child (div); nested data-ish
		// table preserved inside
		expect(root.querySelector(':scope > table')).toBeNull();
		const div = root.querySelector('div');
		expect(div).not.toBeNull();
		const nested = div!.querySelector('table');
		expect(nested).not.toBeNull();
		expect(nested!.querySelectorAll('td')).toHaveLength(2);
		expect(nested!.querySelector('p')!.textContent).toBe('inner');
	});

	test('behavior: mutation snapshot — nested layout tables are unwrapped in the same pass', () => {
		// Both tables are snapshotted before mutation; the outer unwrap
		// replaces the outer table with its single block child (div), and the
		// still-attached inner layout table is then processed from the same
		// document-order snapshot.
		const document = parseDocument(
			'<div id="root"><table><tr><td><div><table><tr><td><p>inner</p></td></tr></table></div></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		unwrapLayoutTables(root);
		expect(root.querySelector('table')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('inner');
	});

	test('debug logging: count emits only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

		const quietDoc = parseDocument('<div id="root"><table><tr><td><p>a</p></td></tr></table></div>');
		unwrapLayoutTables(quietDoc.getElementById('root')!, false);
		expect(spy).not.toHaveBeenCalled();

		const loudDoc = parseDocument('<div id="root"><table><tr><td><p>a</p></td></tr></table></div>');
		unwrapLayoutTables(loudDoc.getElementById('root')!, true);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0]).toEqual(['html2md:', 'Unwrapped layout tables:', 1]);
	});
});
