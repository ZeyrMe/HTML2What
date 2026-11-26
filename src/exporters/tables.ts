import type { ProfileTableNode } from '../profile/nodes';

/** Native pipe tables can retain only a single header and inline cell paragraphs. */
export function isSimpleTable(table: ProfileTableNode, targets: ReadonlySet<string>): boolean {
	const first = table.rows[0];
	const homogeneous = first === undefined || (first.cells.length > 0 && first.cells.every(cell => cell.header));
	return homogeneous && table.caption === undefined && table.rows.every((row, index) =>
		row.section !== 'foot' && (index === 0 || row.section !== 'head') && row.cells.every(cell =>
			(cell.rowSpan ?? 1) === 1 && (cell.colSpan ?? 1) === 1 &&
			(index === 0 || !cell.header) && cell.children.length <= 1 &&
			(cell.children[0] === undefined || (cell.children[0].kind === 'paragraph' && !targets.has(cell.children[0].id) && !cell.children[0].children.some(child => child.kind === 'break')))));
}
