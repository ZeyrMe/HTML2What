/**
 * RFC-5202 Story C — the GFM extension strategies.
 *
 * Pure, flavor-owned policies for the four GFM extensions the GFM renderer
 * enables on top of the shared Story A primitives: GFM text escaping (the
 * CommonMark rules plus strikethrough `~`), pipe tables, task-list item
 * markers, autolinks, and the GFM alert mapping for callouts. No DOM, no
 * host globals, no module state, no flavor conditionals — the CommonMark
 * renderer never imports this module and stays byte-identical.
 *
 * Task lists and autolinks deserve a note on the Profile node algebra
 * (RFC-3101): the closed set carries no checkbox state and no
 * "bare autolink" distinction. Both GFM constructs are therefore
 * re-materialized, never invented:
 * - a task item is a list item whose first text run begins with a literal
 *   `[ ] ` / `[x] ` marker (exactly how a GFM task list degrades into the
 *   Profile's text semantics upstream), and re-emitting the marker is a
 *   round-trip-preserving transformation;
 * - an autolink is a link whose visible label equals its `href`, emitted as
 *   the angle-bracket form GFM defines. Any other link keeps the inline
 *   `[label](dest)` form.
 */

import type { EscapeRule } from '../commonmark/primitives';

// -- GFM text escaping --------------------------------------------------------

/**
 * The GFM text-escape policy, injected into the shared
 * `escapeMarkdownText` primitive. Same declaration-order contract as the
 * CommonMark table (backslash first), plus `~` so plain-text tilde runs can
 * never open or close a GFM strikethrough span.
 */
export const GFM_TEXT_ESCAPE_RULES: readonly EscapeRule[] = Object.freeze([
	[/\\/g, '\\\\'],
	[/[*_]/g, '\\$&'],
	[/`/g, '\\`'],
	[/[[\]]/g, '\\$&'],
	[/!(?=\[)/g, '\\!'],
	[/~/g, '\\~']
] as const);

// -- Pipe tables ---------------------------------------------------------------

/** One rendered pipe-table row (cells already pipe-escaped, single-line). */
export type PipeTableRow = readonly string[];

/**
 * Render one GFM pipe table from already-rendered, already-escaped cell
 * content. The Profile node algebra carries no column alignment, so the
 * delimiter row uses plain `---` cells. All rows determine the width: an
 * absent or shorter header must never truncate body cells.
 */
export function renderPipeTable(header: PipeTableRow, rows: readonly PipeTableRow[]): string {
	const width = rows.reduce((maximum, row) => Math.max(maximum, row.length), header.length);
	if (width === 0) return '';
	const line = (cells: PipeTableRow): string => {
		const padded: string[] = [];
		for (let index = 0; index < width; index += 1) {
			padded.push(cells[index] ?? '');
		}
		return `| ${padded.join(' | ')} |`;
	};
	const delimiter = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
	const lines = [line(header), delimiter];
	for (const row of rows) {
		lines.push(line(row));
	}
	return lines.join('\n');
}

// -- Task lists ----------------------------------------------------------------

/** The task state recovered from a literal leading task marker. */
export interface TaskMarker {
	readonly checked: boolean;
}

const TASK_MARKER_PATTERN = /^\[( |x|X)\] /;

/**
 * Test one raw (pre-escaping) text value for a leading GFM task marker.
 * Returns the marker's state, or `null` when the text carries none.
 */
export function matchTaskMarker(value: string): TaskMarker | null {
	const match = TASK_MARKER_PATTERN.exec(value);
	if (match === null) return null;
	return { checked: match[1] !== ' ' };
}

/** The canonical marker emitted for one task item (lowercase `x`). */
export function renderTaskMarker(checked: boolean): string {
	return checked ? '[x] ' : '[ ] ';
}

// -- Autolinks -------------------------------------------------------------------

/**
 * Format one link as a GFM autolink when the visible label equals the
 * destination: angle-bracketed form for scheme URLs and email addresses
 * with no whitespace or angle brackets (the GFM autolink grammar). Returns
 * `null` when the link must keep the inline `[label](dest)` form.
 */
export function formatGfmAutolink(href: string, label: string): string | null {
	if (label.length === 0 || label !== href) return null;
	const email = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
	const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]*$/;
	if (email.test(href) || scheme.test(href)) {
		return `<${href}>`;
	}
	return null;
}

// -- GFM alerts -------------------------------------------------------------------

/**
 * The GFM alert tag for one Profile callout kind. The Profile closed set
 * (`profile/nodes`) is exactly the GFM alert closed set, so the mapping is
 * total: `note` → `[!NOTE]`, …, `caution` → `[!CAUTION]`.
 */
export function renderGfmAlertTag(kind: string): string {
	return `[!${kind.toUpperCase()}]`;
}
