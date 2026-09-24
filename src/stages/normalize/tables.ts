import { BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { logDebug } from '../../utils';
import { isDirectTableChild } from '../../utils/dom';

/**
 * RFC-6201 Story C batch — legacy table standardization moves to the table
 * boundary.
 *
 * `standardizeTables` owns the two table-specific legacy branches that used
 * to live at the tail of the `standardizeElements` body (empty-table removal
 * and single-column layout-table unwrap). Behavior, DOM operations, order
 * (removal first, then unwrap), and the combined processed-count/debug
 * semantics (`Converted embedded elements:`) are unchanged from the legacy
 * body; only the module ownership moved.
 */
export function standardizeTables(element: Element, doc: Document, debug: boolean = false): void {
	let processedCount = 0;
	processedCount += removeEmptyTables(element);
	processedCount += unwrapSingleColumnTables(element, doc);
	logDebug(debug, 'Converted embedded elements:', processedCount);
}

/**
 * Remove tables whose cells carry no meaningful text and no media in any
 * cell. Migrated verbatim from the `standardizeElements` body.
 */
function removeEmptyTables(element: Element): number {
	let count = 0;
	for (const table of Array.from(element.querySelectorAll('table'))) {
		if (!table.parentNode) continue;
		const cells = table.querySelectorAll('td, th');
		if (cells.length > 0
			&& Array.from(cells).every(cell => !(cell.textContent || '').trim())
			&& !table.querySelector('img, picture, video, audio, iframe, svg, math')) {
			table.remove();
			count++;
		}
	}
	return count;
}

/**
 * Unwrap single-column layout tables (used for styling/positioning, not
 * data), detected via direct-child cells/rows so nested tables are not
 * matched. Migrated verbatim from the `standardizeElements` body; tables
 * with direct header cells are data tables and are skipped.
 */
function unwrapSingleColumnTables(element: Element, doc: Document): number {
	let count = 0;
	const tables = Array.from(element.querySelectorAll('table'));
	tables.forEach(table => {
		if (!table.parentNode) return;

		const directCells = Array.from(table.querySelectorAll('td, th'))
			.filter(cell => isDirectTableChild(cell, table));

		// Skip data tables that have direct header cells
		if (directCells.some(cell => cell.tagName === 'TH')) return;

		const directRows = Array.from(table.querySelectorAll('tr'))
			.filter(row => isDirectTableChild(row, table));
		if (directRows.length === 0) return;

		// Check that every row has at most one direct cell
		const isSingleColumn = directRows.every(tr =>
			directCells.filter(cell => cell.parentNode === tr).length <= 1
		);
		if (!isSingleColumn) return;

		const fragment = doc.createDocumentFragment();
		directCells.forEach(cell => {
			while (cell.firstChild) {
				fragment.appendChild(cell.firstChild);
			}
		});
		table.replaceWith(fragment);
		count++;
	});
	return count;
}

/**
 * RFC-6201 Story C — normalize-stage layout-table unwrap.
 *
 * `unwrapLayoutTables` migrated verbatim from `src/standardize.ts` as
 * part of the normalize-stage boundary move. Behavior and DOM operations
 * are unchanged: after selector removal, some tables end up with only one
 * non-empty cell (e.g. a TOC cell was emptied). If that cell holds a
 * single block element, the table is just a layout wrapper and should be
 * unwrapped. Tables with explicit structure hints (thead/tfoot/th/caption)
 * are data tables and are skipped; only direct cells are checked to avoid
 * matching nested tables. The module-level `_debug` flag was replaced by
 * an explicit `debug` parameter at the move; the algorithm itself is
 * unchanged in this move; replacing it is left for later RFC-6201 work.
 */
export function unwrapLayoutTables(element: Element, debug: boolean = false): void {
	const tables = Array.from(element.querySelectorAll('table'));
	let count = 0;

	for (const table of tables) {
		if (!table.parentNode) continue;

		// Skip data tables with explicit structure hints
		if (table.querySelector('thead, tfoot, th, caption')) continue;

		// Only check direct cells to avoid matching nested tables
		const cells = Array.from(table.querySelectorAll(':scope > tbody > tr > td, :scope > tr > td'));
		const nonEmptyCells = cells.filter(td => td.textContent?.trim());

		if (nonEmptyCells.length !== 1) continue;

		const cell = nonEmptyCells[0];
		if (!cell) continue;
		const children = Array.from(cell.children).filter(
			c => c.textContent?.trim()
		);

		const onlyChild = children[0];
		if (children.length === 1 && onlyChild && BLOCK_LEVEL_ELEMENTS.has(onlyChild.tagName.toLowerCase())) {
			table.replaceWith(onlyChild);
			count++;
		}
	}

	logDebug(debug, 'Unwrapped layout tables:', count);
}
