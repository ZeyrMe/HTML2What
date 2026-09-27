import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { standardizeTables } from '../../src/stages/normalize/tables';
import { normalizeContent } from '../../src/stages/normalize/stage';

const srcRoot = join(__dirname, '../../src');
const pipelinePath = join(srcRoot, 'stages/normalize/stage.ts');
const elementsPath = join(srcRoot, 'stages/normalize/elements.ts');
const tablesPath = join(srcRoot, 'stages/normalize/tables.ts');

describe('RFC-6201 incremental batch — legacy table standardization boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: source ownership — the table algorithm lives in tables.ts, not elements.ts', () => {
		const elementsSource = readFileSync(elementsPath, 'utf8');
		const tablesSource = readFileSync(tablesPath, 'utf8');

		// no table algorithm remains in elements.ts
		expect(elementsSource).not.toContain('isDirectTableChild');
		expect(elementsSource).not.toMatch(/querySelectorAll\('table'\)/);
		expect(elementsSource).not.toContain('isSingleColumn');
		expect(elementsSource).not.toContain('td, th');

		// the moved algorithm lives in the table boundary
		expect(tablesSource).toContain('export function standardizeTables');
		expect(tablesSource).toContain('function removeEmptyTables');
		expect(tablesSource).toContain('function unwrapSingleColumnTables');
		expect(tablesSource).toContain('isDirectTableChild');
	});

	test('fail-closed: table traversal has no executable root-wide selector calls', () => {
		const source = readFileSync(tablesPath, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/\/\/.*$/gm, '');
		expect(source).not.toMatch(/\.\s*querySelector(?:All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
		expect(source).not.toContain(':scope');
	});

	test('fail-closed: pipeline wires standardizeTables at the old element-standardization dispatch body point', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		expect(source).toContain(
			"import { unwrapLayoutTables, standardizeTables } from './tables';"
		);
		expect(source).toContain(
			"step('standardizeTables', () => standardizeTables(element, doc, debug));"
		);

		// runs after the element rules and before resolveSvgColors
		const elementsIdx = source.indexOf("step('normalizeElements'");
		const tablesIdx = source.indexOf("step('standardizeTables'");
		const svgIdx = source.indexOf("step('resolveSvgColors'");
		expect(elementsIdx).toBeGreaterThan(-1);
		expect(tablesIdx).toBeGreaterThan(elementsIdx);
		expect(svgIdx).toBeGreaterThan(tablesIdx);
		// exactly one call site
		expect(source.indexOf("step('standardizeTables'", tablesIdx + 1)).toBe(-1);

		// the later unwrapLayoutTables step is preserved and remains the
		// distinct, later unwrap (no duplicate work: the two steps are
		// different algorithms and both still run exactly once).
		const layoutIdx = source.indexOf("step('unwrapLayoutTables'");
		expect(layoutIdx).toBeGreaterThan(svgIdx);
		expect(source.indexOf("step('unwrapLayoutTables'", layoutIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof standardizeTables).toBe('function');
	});

	test('behavior: tables with only empty cells are removed; media-only tables preserved', () => {
		const empty = parseDocument('<div id="root"><table><tr><td></td><td> </td></tr></table></div>');
		standardizeTables(empty.getElementById('root')!, empty);
		expect(empty.querySelector('table')).toBeNull();

		const media = parseDocument(
			'<div id="root"><table><tr><td><video src="v.mp4"></video></td><td><video src="w.mp4"></video></td></tr></table></div>'
		);
		standardizeTables(media.getElementById('root')!, media);
		expect(media.querySelector('table')).not.toBeNull();
	});

	test('behavior: single-column layout tables are unwrapped, th data tables preserved', () => {
		const layout = parseDocument(
			'<div id="root"><table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table></div>'
		);
		standardizeTables(layout.getElementById('root')!, layout);
		expect(layout.querySelector('table')).toBeNull();
		expect(layout.querySelectorAll('p')).toHaveLength(2);

		const data = parseDocument(
			'<div id="root"><table><tr><th>H</th></tr><tr><td><p>a</p></td></tr></table></div>'
		);
		standardizeTables(data.getElementById('root')!, data);
		expect(data.querySelector('table')).not.toBeNull();
	});

	test('behavior: removal runs before unwrap (empty single-cell table is removed, not unwrapped)', () => {
		const document = parseDocument('<div id="root"><table><tr><td></td></tr></table></div>');
		const root = document.getElementById('root')!;
		standardizeTables(root, document);
		expect(root.querySelector('table')).toBeNull();
		expect(root.textContent).toBe('');
	});

	test('behavior: supplied root excludes itself and isolates sibling tables', () => {
		const document = parseDocument(
			'<div id="outer"><table id="target"><tr><td></td></tr></table>' +
			'<table id="sibling"><tr><td></td></tr></table></div>'
		);
		const target = document.getElementById('target')!;
		standardizeTables(target, document);
		// The table root itself is not a descendant match, and the sibling is
		// outside the supplied root. Both must remain untouched.
		expect(document.getElementById('target')).not.toBeNull();
		expect(document.getElementById('sibling')).not.toBeNull();

		const wrapper = document.createElement('div');
		wrapper.innerHTML = '<table><tr><td></td></tr></table>';
		const nested = wrapper.firstElementChild!;
		standardizeTables(wrapper, document);
		expect(wrapper.querySelector('table')).toBeNull();
		expect(nested.parentNode).toBeNull();
	});

	test('behavior: nested table cells are not matched by the direct-child unwrap', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td>a</td><td>b</td></tr></table>' +
				'<table><tr><td><table><tr><td>x</td><td>y</td></tr></table></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		standardizeTables(root, document);
		// multi-column outer table survives; the outer single-column wrapper
		// table is unwrapped but the nested multi-column table survives, so
		// exactly two tables remain (the original multi-column one and the
		// nested one), each with two cells.
		const remaining = root.querySelectorAll('table');
		expect(remaining).toHaveLength(2);
		for (const table of remaining) {
			expect(table.querySelectorAll(':scope > tbody > tr > td, :scope > tr > td')).toHaveLength(2);
		}
	});

	test('behavior: idempotence — a second pass makes no further changes', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td></td></tr></table>' +
				'<table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		standardizeTables(root, document);
		const afterFirst = root.innerHTML;
		standardizeTables(root, document);
		expect(root.innerHTML).toBe(afterFirst);
		expect(root.querySelectorAll('p')).toHaveLength(2);
	});

	test('debug/processed-count semantics: the combined legacy debug line covers both branches', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td></td></tr></table>' +
				'<table><tr><td><p>a</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		// exercising both debug=false and debug=true paths must not throw and
		// must produce identical DOM: the debug flag only gates logging.
		standardizeTables(root, document);
		const afterQuiet = root.innerHTML;
		expect(root.querySelector('table')).toBeNull();

		const document2 = parseDocument(
			'<div id="root"><table><tr><td></td></tr></table>' +
				'<table><tr><td><p>a</p></td></tr></table></div>'
		);
		const root2 = document2.getElementById('root')!;
		standardizeTables(root2, document2, true);
		expect(root2.innerHTML).toBe(afterQuiet);

		// the single combined legacy debug line (message + shared count)
		// still exists in the table module, preserving the processed-count
		// semantics of the old element-standardization dispatch tail.
		const tablesSource = readFileSync(tablesPath, 'utf8');
		expect(tablesSource).toContain("logDebug(debug, 'Converted embedded elements:', processedCount);");
		expect(tablesSource).not.toContain('standardizeTables(element, doc, debug, subProfile)');
	});
	test('fail-closed: no legacy dispatch dependency — tables.ts owns its own contract', () => {
		const source = readFileSync(tablesPath, 'utf8');

		// no import of, or reference to, the element-standardization dispatch
		expect(source).not.toContain("from './elements'");
		expect(source).not.toContain('normalizeElements');

		// no legacy-attribution residue in docstrings: the contract is stated
		// canonically, not as a migration from a former owner
		expect(source).not.toMatch(/migrated verbatim/i);
		expect(source).not.toMatch(/legacy/i);

		// argument contract: exactly (element, doc, debug) — no sub-profile
		// or dispatch-context parameters survive
		expect(source).toMatch(
			/export function standardizeTables\(element: Element, doc: Document, debug: boolean = false\): void \{/
		);
	});

	test('behavior: candidate snapshot — a nested empty table inside a removed empty table leaves no residue', () => {
		const document = parseDocument(
			'<div id="root"><table id="outer"><tr><td><table id="inner"><tr><td></td></tr></table></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		standardizeTables(root, document);
		// outer (all cells empty, no media) is removed; the snapshotted inner
		// empty table is also processed, so no detached table residue remains
		expect(root.querySelectorAll('table')).toHaveLength(0);
		expect(root.textContent).toBe('');
	});

	test('behavior: direct-cell determination — nested table rows/cells never count toward the outer table', () => {
		const document = parseDocument(
			'<div id="root"><table id="outer"><tr>' +
				'<td><table id="nested"><tr><td>x</td></tr></table></td>' +
				'<td><p>keep</p></td>' +
				'</tr></table></div>'
		);
		const root = document.getElementById('root')!;
		standardizeTables(root, document);
		// the outer table has two direct cells in one row, so it is not
		// single-column; the nested single-column table's cells are not
		// direct cells of the outer table and the nested table itself is
		// unwrapped by its own candidacy
		expect(root.querySelector('#outer')).not.toBeNull();
		expect(root.querySelector('#nested')).toBeNull();
		expect(root.querySelector('#outer')!.textContent).toContain('keep');
		expect(root.querySelector('#outer')!.textContent).toContain('x');
	});

	test('pipeline ordering: normalizeContent still removes empty tables and unwraps single-column layout tables end to end', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td></td></tr></table>' +
				'<table><tr><td><p>layout</p></td></tr><tr><td><p>layout2</p></td></tr></table>' +
				'<table><thead><tr><th>H</th></thead><tr><td>data</td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		normalizeContent(root, { title: 'T' }, document);
		// empty table removed, single-column layout table unwrapped, data table preserved
		const tables = root.querySelectorAll('table');
		expect(tables).toHaveLength(1);
		expect(tables[0]!.querySelector('th')).not.toBeNull();
		expect(root.textContent).toContain('layout');
	});
});
