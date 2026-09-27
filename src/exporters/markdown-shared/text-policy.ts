/**
 * RFC-5102 Story A — explicit text policy for the Profile-based legacy
 * markdown renderer.
 *
 * The legacy markdown flavor's whitespace, escaping and block-separation
 * behavior used to be implicit inside Turndown (`src/markdown.ts`). The
 * Profile renderer states it as named pure functions so no whitespace or
 * escaping decision is scattered across node visitors:
 *
 * - `collapseWhitespace` — the whitespace policy: a Profile text node's raw
 *   value collapses runs of whitespace to a single space. Whitespace
 *   collapsing happens here (renderer-side, explicit) rather than by
 *   accident, because Profile text values are raw and the canonicalizer
 *   contract is upstream (RFC-3202).
 * - `escapeLegacyText` — the escaping policy, mirroring the legacy flavor
 *   byte for byte: Turndown's default escape table plus the legacy `<`
 *   HTML-tag escape added in `createMarkdownContent` (issue #285). Only `<`
 *   that opens an HTML tag is escaped, so email/URL autolinks and "a < b"
 *   stay intact. Do not "fix" this table without a behavior RFC — the
 *   escaping surface is locked by the hard-fork Profile/golden baseline.
 * - `renderCodeSpan` — inline code spans are never escaped (backslashes are
 *   literal inside a span); the delimiter is chosen one backtick longer
 *   than any run inside the value, and a space pads a value that starts or
 *   ends with a backtick so the span cannot run together.
 * - `joinBlocks` / `normalizeInline` — the block-separation policy: two
 *   top-level blocks are separated by exactly one blank line, and an
 *   assembled inline run is normalized (single spaces, trimmed, no space
 *   before a hard break) before it becomes a line of markdown.
 *
 * Module constraints (RFC-5102 / RFC-2301 boundary):
 * - DOM-free and host-global-free: the only module specifier is the sibling
 *   pure render module `../render/markdown-format` (shared legacy-flavor
 *   formatting rules, itself import-free) — no DOM, URL, parser, source,
 *   rules or registry dependencies — so this module is portable to any
 *   environment.
 * - Pure functions only: no module state, no side effects; the same input
 *   always produces the same output.
 */

import { escapeLegacyTagOpeners } from './markdown-format';

/**
 * Whitespace policy: collapse every run of whitespace (spaces, tabs,
 * newlines) in a raw Profile text value to a single space. Per-node
 * collapsing keeps hard breaks (separate `break` nodes) intact while making
 * the final inline assembly deterministic.
 */
export function collapseWhitespace(value: string): string {
	return value.replace(/[ \t\n\r\f]+/g, ' ');
}

/**
 * The legacy escape table, in Turndown's declaration order. Order matters:
 * the backslash escape must run first so later rules do not escape the
 * backslashes this table itself introduces. Behavior is frozen by the RFC
 * goldens; changes belong to a behavior RFC, not here.
 */
const LEGACY_TEXT_ESCAPES: readonly (readonly [RegExp, string])[] = Object.freeze([
	[/\\/g, '\\\\'],
	[/\*/g, '\\*'],
	[/^-/g, '\\-'],
	[/^\+ /g, '\\+ '],
	[/^(=+)/g, '\\$1'],
	[/^(#{1,6}) /g, '\\$1 '],
	[/`/g, '\\`'],
	[/^~~~/g, '\\~~~'],
	[/\[/g, '\\['],
	[/\]/g, '\\]'],
	[/^>/g, '\\>'],
	[/_/g, '\\_'],
	[/^(\d+)\. /g, '$1\\. ']
] as const);

/**
 * Escape policy for plain text content in the legacy markdown flavor:
 * Turndown's default escape table, then the legacy `<` HTML-tag escape
 * (issue #285) via the single shared implementation in
 * `../render/markdown-format`, so the Profile renderer and the legacy DOM
 * renderer (`src/markdown.ts`) stay byte-identical.
 */
export function escapeLegacyText(value: string): string {
	let escaped = value;
	for (const [pattern, replacement] of LEGACY_TEXT_ESCAPES) {
		escaped = escaped.replace(pattern, replacement);
	}
	return escapeLegacyTagOpeners(escaped);
}

/**
 * Render an inline code span for the legacy flavor. The value is used raw —
 * never escaped — and the delimiter is a backtick run one longer than the
 * longest run inside the value (CommonMark span rule); a value that starts
 * or ends with a backtick is padded with a single space so the span cannot
 * merge with its own delimiter.
 */
export function renderCodeSpan(value: string): string {
	let longestRun = 0;
	for (const run of value.match(/`+/g) ?? []) {
		if (run.length > longestRun) longestRun = run.length;
	}
	const delimiter = '`'.repeat(longestRun + 1);
	const padded =
		value.startsWith('`') || value.endsWith('`') ? ` ${value} ` : value;
	return `${delimiter}${padded}${delimiter}`;
}

/**
 * Table-cell policy for the legacy flavor (from the legacy table rule in
 * `src/markdown.ts`): a rendered cell is one line — hard-break markers and
 * stray newlines collapse to a single space, non-breaking spaces become
 * plain spaces — surrounding space is trimmed, and every pipe is then
 * backslash-escaped so cell content can never break the row. Pipe escaping
 * runs last and on the full rendered cell, so pipes inside link
 * labels/destinations are escaped exactly like the legacy renderer did.
 * Interior space runs are *not* collapsed: the canonicalizer and renderer
 * above this boundary already emit the legacy spacing (two spaces between
 * adjacent p/div blocks in a cell, hard-break line endings), and collapsing
 * here would destroy it.
 */
export function escapeLegacyTableCell(value: string): string {
	return value
		.replace(/\u00a0/g, ' ')
		.replace(/\n/g, ' ')
		.trim()
		.replace(/\|/g, '\\|');
}

/**
 * Block-separation policy: join rendered blocks with exactly one blank
 * line, skipping blocks that rendered to nothing (an empty block carries no
 * content, so dropping its separator loses nothing). An all-empty input
 * yields the empty string.
 */
export function joinBlocks(blocks: readonly string[]): string {
	return blocks.filter(block => block.length > 0).join('\n\n');
}

/**
 * Inline policy: normalize an assembled inline run — collapse space/tab
 * runs to a single space, drop spaces around hard-break markers, trim each
 * line's leading edge and the run's ordinary edge whitespace, then
 * materialize each hard break as the legacy flavor's `"  \n"` (Turndown's
 * `br` option default). A trailing hard break survives the trim: a terminal
 * `break` node (e.g. `<p>First<br></p>`) still renders its `"  \n"`, while
 * plain-text runs are trimmed exactly as before. The `\n` markers here are
 * only hard breaks emitted by `break` nodes; text-node newlines were already
 * collapsed by {@link collapseWhitespace}.
 */
export function normalizeInline(value: string): string {
	return value
		.replace(/[ \t]+/g, ' ')
		.replace(/ ?\n ?/g, '\n')
		.split('\n')
		.map(line => line.replace(/^ +/, ''))
		.join('\n')
		.replace(/^\s+/, '')
		.replace(/[^\S\n]+$/, '')
		.replace(/\n/g, '  \n');
}
