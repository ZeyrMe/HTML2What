import { BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { logDebug } from '../../utils';
import { isDirectTableChild } from '../../utils/dom';

/**
 * RFC-6201 Story C batch — legacy table standardization moves to the table
 * boundary.
 *
 * `standardizeTables` owns the two table-specific legacy branches that used
 * to live at the tail of the element-standardization dispatch (`normalizeElements`) body (empty-table removal
 * and single-column layout-table unwrap). Behavior, DOM operations, order
 * (removal first, then unwrap), and the combined processed-count/debug
 * semantics (`Converted embedded elements:`) are unchanged from the legacy
 * body; only the module ownership moved.
 *
 * RFC-6201 Story C bounded task: the legacy root-wide
 * `querySelector`/`querySelectorAll(:scope)` scans were replaced with
 * explicit root-scoped, document-order child traversal and local
 * tag/attribute checks. The traversal semantics are preserved exactly:
 * the passed-in root itself is never matched (only descendants, as with
 * the original selectors), descendant collections are document-ordered
 * snapshots, and nested-table isolation is unchanged.
 */
export function standardizeTables(element: Element, doc: Document, debug: boolean = false): void {
	let processedCount = 0;
	processedCount += removeEmptyTables(element);
	processedCount += unwrapSingleColumnTables(element, doc);
	logDebug(debug, 'Converted embedded elements:', processedCount);
}

const TABLE_TAGS = new Set(['table']);
const CELL_TAGS = new Set(['td', 'th']);
const ROW_TAGS = new Set(['tr']);
const MEDIA_TAGS = new Set(['img', 'picture', 'video', 'audio', 'iframe', 'svg', 'math']);
const STRUCTURE_HINT_TAGS = new Set(['thead', 'tfoot', 'th', 'caption']);

/**
 * Module-private helper: collect descendant elements (never the root itself)
 * whose localName is in `tags`, in document order. Replaces root-wide
 * `querySelectorAll` scans so linkedom/JSDOM selector quirks cannot leak
 * into the table family algorithm.
 */
function collectDescendants(root: Element, tags: Set<string>): Element[] {
	const result: Element[] = [];
	const visit = (parent: Element): void => {
		for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
			if (tags.has(child.localName)) result.push(child);
			visit(child);
		}
	};
	visit(root);
	return result;
}

/**
 * Module-private helper: check whether any strict descendant of `root` has a
 * localName in `tags`. Early-exit replacement for `querySelector(tagList)`.
 */
function subtreeHasTag(root: Element, tags: Set<string>): boolean {
	const has = (parent: Element): boolean => {
		for (let child = parent.firstElementChild; child; child = child.nextElementSibling) {
			if (tags.has(child.localName)) return true;
			if (has(child)) return true;
		}
		return false;
	};
	return has(root);
}

/**
 * Module-private helper: collect the direct structural cells of a table —
 * exactly the elements matched by `:scope > tbody > tr > td, :scope > tr > td`
 * — in document order. Only TD cells; TH is not part of this structural
 * selector. Nested tables are naturally excluded because only the strict
 * table > (tbody >) tr > td chain is walked.
 */
function collectDirectStructuralCells(table: Element): Element[] {
	const cells: Element[] = [];
	for (let section = table.firstElementChild; section; section = section.nextElementSibling) {
		if (section.localName === 'tbody') {
			for (let row = section.firstElementChild; row; row = row.nextElementSibling) {
				if (row.localName !== 'tr') continue;
				for (let cell = row.firstElementChild; cell; cell = cell.nextElementSibling) {
					if (cell.localName === 'td') cells.push(cell);
				}
			}
		} else if (section.localName === 'tr') {
			for (let cell = section.firstElementChild; cell; cell = cell.nextElementSibling) {
				if (cell.localName === 'td') cells.push(cell);
			}
		}
	}
	return cells;
}

/**
 * Remove tables whose cells carry no meaningful text and no media in any
 * cell. Migrated verbatim from the element-standardization dispatch (`normalizeElements`) body.
 */
function removeEmptyTables(element: Element): number {
	let count = 0;
	for (const table of collectDescendants(element, TABLE_TAGS)) {
		if (!table.parentNode) continue;
		const cells = collectDescendants(table, CELL_TAGS);
		if (cells.length > 0
			&& cells.every(cell => !(cell.textContent || '').trim())
			&& !subtreeHasTag(table, MEDIA_TAGS)) {
			table.remove();
			count++;
		}
	}
	return count;
}

/**
 * Unwrap single-column layout tables (used for styling/positioning, not
 * data), detected via direct-child cells/rows so nested tables are not
 * matched. Migrated verbatim from the element-standardization dispatch (`normalizeElements`) body; tables
 * with direct header cells are data tables and are skipped.
 */
function unwrapSingleColumnTables(element: Element, doc: Document): number {
	let count = 0;
	const tables = collectDescendants(element, TABLE_TAGS);
	tables.forEach(table => {
		if (!table.parentNode) return;

		const directCells = collectDescendants(table, CELL_TAGS)
			.filter(cell => isDirectTableChild(cell, table));

		// Skip data tables that have direct header cells
		if (directCells.some(cell => cell.tagName === 'TH')) return;

		const directRows = collectDescendants(table, ROW_TAGS)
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
 * Canonical normalize-stage contract: layout-table unwrap.
 *
 * After the earlier table steps, some tables end up with exactly one
 * non-empty cell (e.g. a TOC cell was emptied). Contract, in order:
 *
 * 1. Candidate tables are the strict descendants of the supplied root,
 *    snapshotted in document order before any mutation; the root itself is
 *    never a candidate. Tables detached by an earlier mutation in the same
 *    pass are skipped via the parentNode guard.
 * 2. A table carrying any structure hint (thead/tfoot/th/caption anywhere in
 *    its subtree) is a data table and is skipped.
 * 3. Only direct structural cells — the strict table > (tbody >) tr > td
 *    chain — are counted; nested tables' cells never contribute.
 * 4. Exactly one non-empty direct cell whose non-empty element children
 *    reduce to a single block-level element: the table is a layout wrapper
 *    and is replaced by that single block element. Anything else (multiple
 *    non-empty cells, inline-only or multi-child body) is preserved.
 *
 * The step takes an explicit `debug` flag and reports the per-pass unwrap
 * count; it has no dependency on the element-standardization dispatch and
 * performs no selector-based scans — all traversal is local, tag-based, and
 * port-implementation independent.
 */
export function unwrapLayoutTables(element: Element, debug: boolean = false): void {
	const tables = collectDescendants(element, TABLE_TAGS);
	let count = 0;

	for (const table of tables) {
		if (!table.parentNode) continue;

		// Data tables with any structure hint (thead/tfoot/th/caption)
		// anywhere in the subtree are skipped (local tag check, no selectors)
		if (subtreeHasTag(table, STRUCTURE_HINT_TAGS)) continue;

        // Only direct structural cells count, so nested tables are never matched
		const cells = collectDirectStructuralCells(table);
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
