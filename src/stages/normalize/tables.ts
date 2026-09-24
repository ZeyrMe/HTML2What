import { BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { logDebug } from '../../utils';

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
