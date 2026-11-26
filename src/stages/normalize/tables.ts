import { BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { logDebug } from '../../utils';
import { isDirectTableChild } from '../../utils/dom';

/**
 * Canonical normalize-stage contract: table standardization.
 *
 * One pass over the strict descendants of the supplied root (the root
 * itself is never a candidate), in two ordered steps:
 *
 * 1. Remove empty tables (see `removeEmptyTables`).
 * 2. Unwrap single-column layout tables (see `unwrapSingleColumnTables`).
 *
 * Candidate tables are snapshotted in document order before each step's
 * mutations; tables detached earlier in the pass are skipped via the
 * parentNode guard. The pass is self-contained: it depends only on its
 * `element`/`doc`/`debug` arguments and local tag-based traversal — no
 * selector scans, no dependency on any other normalize module.
 *
 * Debug semantics: a single combined line `Converted embedded elements:`
 * reports the total processed count across both steps (removals plus
 * unwraps); the debug flag only gates logging and never alters the DOM.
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
 * Canonical contract: empty-table removal.
 *
 * A descendant table is removed when both hold:
 *
 * 1. It has at least one `td`/`th` cell anywhere in its subtree (nested
 *    tables' cells included) and every such cell's text content is empty
 *    after trimming.
 * 2. Its subtree contains no media element (`img`, `picture`, `video`,
 *    `audio`, `iframe`, `svg`, `math`).
 *
 * Candidates are snapshotted in document order before any removal; a table
 * already detached by an earlier removal in the same pass is skipped via
 * the parentNode guard. Detached tables (no parent) are never touched.
 */
function removeEmptyTables(element: Element): number {
	let count = 0;
	for (const table of collectDescendants(element, TABLE_TAGS)) {
		if (!table.parentNode) continue;
		const cells = collectDescendants(table, CELL_TAGS);
		if (cells.length > 0
			&& cells.every(cell => !(cell.textContent || '').trim())
			&& !subtreeHasTag(table, MEDIA_TAGS)
			&& !collectDescendants(table, new Set(['caption'])).some(caption => caption.textContent?.trim())) {
			table.remove();
			count++;
		}
	}
	return count;
}

/**
 * Canonical contract: single-column layout-table unwrap.
 *
 * A descendant table (with a parent) is replaced by the concatenated
 * children of its direct cells when all hold:
 *
 * 1. Direct-cell determination: a cell is direct iff walking up its
 *    ancestor chain reaches this table without crossing another `table`
 *    (`isDirectTableChild`). Cells and rows of nested tables therefore
 *    never contribute.
 * 2. No direct cell is a `th` — a direct header cell marks a data table.
 * 3. The table has at least one direct `tr` row.
 * 4. Every direct row contains at most one direct cell.
 *
 * Replacement moves each direct cell's child nodes, in document order, into
 * a document fragment and swaps the table for it. Candidates are
 * snapshotted before any mutation; already-detached tables are skipped.
 */
function unwrapSingleColumnTables(element: Element, doc: Document): number {
	let count = 0;
	const tables = collectDescendants(element, TABLE_TAGS);
	tables.forEach(table => {
		if (!table.parentNode) return;

		const directCells = collectDescendants(table, CELL_TAGS)
			.filter(cell => isDirectTableChild(cell, table));

		// Skip data tables that have direct header cells
		if (subtreeHasTag(table, STRUCTURE_HINT_TAGS) || directCells.some(cell => cell.hasAttribute('rowspan') || cell.hasAttribute('colspan'))) return;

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
		if (subtreeHasTag(table, STRUCTURE_HINT_TAGS) || collectDescendants(table, CELL_TAGS).some(cell => cell.hasAttribute('rowspan') || cell.hasAttribute('colspan'))) continue;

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

/** Builder inputs may bypass DOM normalization; apply the same finite layout policy. */
export function standardizeTablesForProfile(root: Element): void {
	const holder = root.ownerDocument.createElement('div');
	root.replaceWith(holder);
	holder.appendChild(root);
	standardizeTables(holder, root.ownerDocument);
	unwrapLayoutTables(holder);
	holder.replaceWith(...Array.from(holder.childNodes));
}
