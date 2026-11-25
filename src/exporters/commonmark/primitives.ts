/**
 * RFC-5202 Story A — pure standard-Markdown primitives shared by the
 * CommonMark and GFM exporters.
 *
 * These five primitives are the flavor-neutral core both target flavors
 * build on (RFC-5202): fenced code blocks, escaping, list indentation,
 * link destination formatting, and block separation. Each is a pure string
 * function — no DOM, no host globals, no module state, no side effects —
 * and none of them branches on the output flavor. Flavor differences are
 * injected as policy objects ({@link FencePolicy}, {@link TextEscapePolicy},
 * {@link ListIndentationPolicy}, {@link BlockSeparatorPolicy}): a flavor
 * that wants different markers, fence characters, or separators passes its
 * own policy instead of adding an `if (flavor === ...)` chain here.
 *
 * The default policies reproduce the legacy markdown flavor
 * (`src/markdown.ts` and `src/exporters/legacy-markdown/`) byte for byte,
 * so the legacy exporters reuse these primitives without changing output:
 * - fence: backtick fences, minimum length 3, grown past the longest
 *   fence-like run on a line indented by up to three spaces (CommonMark:
 *   such a line can close the block, so the opening fence must be longer
 *   than every one of them);
 * - escaping: caller-supplied backslash-escape rules, the tag-opening
 *   `<` escape (issue #285), pipe escaping for table cells, and
 *   backtick-run code spans (CommonMark span rule);
 * - list indentation: tab indentation, `- ` bullets, `N. ` ordered
 *   markers, continuation lines indented by the list unit;
 * - link destination: paren-escaped destinations, angle-bracket wrapping
 *   for destinations that contain whitespace;
 * - block separator: exactly one blank line between blocks, `  \n` hard
 *   breaks in assembled inline runs.
 *
 * Module constraints:
 * - No imports at all: no DOM, URL, profile, rules, stages, or source
 *   dependencies, and no host globals — portable to any environment.
 * - Pure functions only: no module state, no side effects; the same input
 *   always produces the same output.
 * - No flavor conditionals: this module must not learn which flavor is
 *   rendering; the policy objects are the only extension point.
 */

// -- 1. Fence (fenced code blocks) ------------------------------------------

/** Fence style for code blocks: the fence character and its minimum length. */
export interface FencePolicy {
	/** Fence character; CommonMark allows backtick or tilde fences. */
	readonly fenceCharacter: '`' | '~';
	/** Minimum fence length; the emitted fence always uses at least this many. */
	readonly minLength: number;
}

/** Backtick fences of length 3 — the legacy/default style. */
export const DEFAULT_FENCE_POLICY: FencePolicy = {
	fenceCharacter: '`',
	minLength: 3
};

/**
 * Compute the fence length for one code block: at least the policy minimum,
 * grown one past the longest run of fence characters on a line indented by
 * up to three spaces (CommonMark: such a line can close the block, so the
 * opening fence must be longer than every one of them).
 */
export function computeFenceLength(
	code: string,
	policy: FencePolicy = DEFAULT_FENCE_POLICY
): number {
	const pattern = new RegExp(`^ {0,3}${policy.fenceCharacter}{${policy.minLength},}`, 'gm');
	let longest = policy.minLength;
	for (const run of code.match(pattern) ?? []) {
		const fenceRun = run.replace(/^ +/, '').length;
		if (fenceRun + 1 > longest) longest = fenceRun + 1;
	}
	return longest;
}

/**
 * Render one fenced code block: opening fence with an optional language
 * info string, the verbatim code, and the matching closing fence. The fence
 * is sized by {@link computeFenceLength} on the code. The returned
 * block carries no leading/trailing newlines — block separation is the
 * caller's job ({@link joinBlocks}).
 */
export function renderFencedCodeBlock(
	code: string,
	language: string,
	policy: FencePolicy = DEFAULT_FENCE_POLICY
): string {
	const fence = policy.fenceCharacter.repeat(computeFenceLength(code, policy));
	const lineEnd = code.endsWith('\n') ? '' : '\n';
	return `${fence}${language}\n${code}${lineEnd}${fence}`;
}

// -- 2. Escaping ---------------------------------------------------------------

/** One backslash-escape rule: a global pattern plus its replacement. */
export type EscapeRule = readonly [pattern: RegExp, replacement: string];

/**
 * The set of backslash-escape rules one flavor applies to plain text.
 * Rules run in declaration order; the legacy table must keep the backslash
 * rule first so later rules do not escape the backslashes it introduces.
 */
export interface TextEscapePolicy {
	readonly rules: readonly EscapeRule[];
}

/** Escape policy that leaves the text unchanged. */
export const EMPTY_TEXT_ESCAPE_POLICY: TextEscapePolicy = { rules: [] };

/**
 * Apply a flavor's backslash-escape rules to plain text, in declaration
 * order. The rule set is data, not code: the legacy flavor injects its
 * frozen table, a future CommonMark flavor injects its own.
 */
export function escapeMarkdownText(
	value: string,
	policy: TextEscapePolicy = EMPTY_TEXT_ESCAPE_POLICY
): string {
	let escaped = value;
	for (const [pattern, replacement] of policy.rules) {
		escaped = escaped.replace(pattern, replacement);
	}
	return escaped;
}

/**
 * Escape `<` that opens an HTML tag — a name directly followed by
 * whitespace, `/` or `>` — so tag-like sequences in text (issue #285) are
 * not parsed as raw HTML and swallow the following content. Email/URL
 * autolinks like `<a@b.com>` or `<https://x>` have `@`/`:` after the name
 * and are left intact, as is "a < b".
 */
export function escapeHtmlTagOpenBrackets(value: string): string {
	return value.replace(/<(?=\/?[A-Za-z][A-Za-z0-9-]*(?:\s|\/?>))/g, '\\<');
}

/**
 * Escape every pipe so cell content can never break a pipe-table row.
 * Pipe escaping is always the last step on the full rendered cell, so
 * pipes inside link labels/destinations are escaped too.
 */
export function escapeTableCellPipes(value: string): string {
	return value.replace(/\|/g, '\\|');
}

/**
 * Render an inline code span. The value is used raw — never escaped
 * (backslashes are literal inside a span) — and the delimiter is a
 * backtick run one longer than the longest run inside the value (CommonMark
 * span rule); a value that starts or ends with a backtick is padded with a
 * single space so the span cannot merge with its own delimiter.
 */
export function renderCodeSpan(value: string): string {
	let longestRun = 0;
	for (const run of value.match(/`+/g) ?? []) {
		if (run.length > longestRun) longestRun = run.length;
	}
	const delimiter = '`'.repeat(longestRun + 1);
	const padded = value.startsWith('`') || value.endsWith('`') ? ` ${value} ` : value;
	return `${delimiter}${padded}${delimiter}`;
}

// -- 3. List indentation ---------------------------------------------------------

/** Indentation and marker style for one list flavor. */
export interface ListIndentationPolicy {
	/** Indentation unit per nesting level (the legacy flavor uses a tab). */
	readonly indentUnit: string;
	/** Bullet marker for unordered items (no trailing space added here). */
	readonly bulletMarker: string;
	/** Separator after the ordered item number; CommonMark allows `.` or `)`. */
	readonly orderedSeparator: '.' | ')';
}

/** Tab indentation with `- ` bullets and `N. ` ordered markers (legacy style). */
export const TAB_LIST_INDENTATION: ListIndentationPolicy = {
	indentUnit: '\t',
	bulletMarker: '-',
	orderedSeparator: '.'
};

/** One list item marker to position. */
export interface ListItemMarker {
	/** Ordered items emit their number; unordered items ignore it. */
	readonly ordered: boolean;
	/** 1-based ordinal emitted for an ordered item (ignored for bullets). */
	readonly ordinal: number;
	/** Nesting depth: 0 for a top-level list, +1 per enclosing list. */
	readonly depth: number;
}

/**
 * Render one list item marker: the indentation unit repeated per nesting
 * level (never negative), then the bullet marker or the 1-based item number
 * plus separator, each followed by one space.
 */
export function listItemPrefix(
	item: ListItemMarker,
	policy: ListIndentationPolicy = TAB_LIST_INDENTATION
): string {
	const indent = policy.indentUnit.repeat(Math.max(0, item.depth));
	if (item.ordered) {
		const ordinal = item.ordinal > 999_999_999 ? 1 : item.ordinal;
		return `${indent}${ordinal}${policy.orderedSeparator} `;
	}
	return `${indent}${policy.bulletMarker} `;
}

/**
 * Indent a list item's continuation lines: drop trailing newlines, preserve
 * empty lines, then join the lines with a newline plus the
 * indentation unit. The first line is left unindented — the marker carries
 * it ({@link listItemPrefix}).
 */
export function indentListContinuation(
	content: string,
	policy: ListIndentationPolicy = TAB_LIST_INDENTATION
): string {
	return content.replace(/\n+$/, '').split('\n')
		.map((line, index) => index === 0 || line === '' ? line : `${policy.indentUnit}${line}`).join('\n');
}

/** Relative item layout shared by Markdown flavors; blank paragraphs survive. */
export function renderMarkdownListItem(
	marker: string,
	blocks: readonly { readonly text: string; readonly isList: boolean }[]
): string {
	let body = '';
	for (const block of blocks) {
		if (block.text === '') continue;
		body += (body === '' ? '' : block.isList ? '\n' : '\n\n') + block.text;
	}
	return marker + indentListContinuation(body, { ...TAB_LIST_INDENTATION, indentUnit: ' '.repeat(marker.length) });
}

// -- 4. Link destination ---------------------------------------------------------

/**
 * Format a link destination: a destination without whitespace only has its
 * parentheses escaped; one with whitespace (e.g. a custom app scheme like
 * `myapp:open shared page`) is wrapped in angle brackets with any `<` or `>`
 * escaped so the destination stays a single inline link target. CommonMark
 * forbids unescaped `<` inside an angle-bracketed destination, so leaving it
 * raw would break the whole link construct (output corruption, not just an
 * odd-looking URL).
 */
export function formatLinkDestination(href: string): string {
	if (!/\s/.test(href)) return href.replace(/([()])/g, '\\$1');
	return `<${href.replace(/[<>]/g, '\\$&')}>`;
}

/**
 * Format an optional link title, including the leading space before the
 * closing parenthesis. Returns an empty string for `null`/empty titles;
 * attribute whitespace and delimiters are encoded before paragraph assembly,
 * so the inline hard-break policy cannot rewrite them.
 */
export function formatLinkTitle(title: string | null): string {
	if (!title) return '';
	return ` "${normalizeAttributeNewlines(title).replace(/&/g, '&amp;').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Normalize attribute line endings without treating them as text breaks. */
export function normalizeAttributeNewlines(value: string): string {
	return value
		.replace(/\r\n?/g, '\n')
		.replace(/(\n+\s*)+/g, '\n');
}

// -- 5. Block separator -----------------------------------------------------------

/** Separation style between blocks and inside inline runs. */
export interface BlockSeparatorPolicy {
	/** Separator between rendered blocks (one blank line for both flavors). */
	readonly blockSeparator: string;
	/** Marker materialized for each hard break in an inline run. */
	readonly hardBreakMarker: string;
}

/** One blank line between blocks and the standard two-space hard break. */
export const DEFAULT_BLOCK_SEPARATOR_POLICY: BlockSeparatorPolicy = {
	blockSeparator: '\n\n',
	hardBreakMarker: '  \n'
};

/**
 * Whitespace policy: collapse every run of whitespace (spaces, tabs,
 * newlines) in a raw text value to a single space. Per-node collapsing
 * keeps hard breaks (separate break nodes) intact while making the final
 * inline assembly deterministic.
 */
export function collapseWhitespace(value: string): string {
	return value.replace(/\s+/g, ' ');
}

/**
 * Block-separation policy: join rendered blocks with the policy separator
 * (exactly one blank line by default), skipping blocks that rendered to
 * nothing (an empty block carries no content, so dropping its separator
 * loses nothing). An all-empty input yields the empty string.
 */
export function joinBlocks(
	blocks: readonly string[],
	policy: BlockSeparatorPolicy = DEFAULT_BLOCK_SEPARATOR_POLICY
): string {
	return blocks.filter(block => block.length > 0).join(policy.blockSeparator);
}

/**
 * Trim only the outer boundary of rendered Markdown. Text normalization
 * belongs to text nodes; assembled newlines may belong to alt/title fields.
 */
export function trimInline(value: string): string {
	return value.trim();
}

/** Apply break spacing to explicit break nodes, never to serialized fields. */
export function joinInlineParts(parts: readonly { readonly value: string; readonly hardBreak: boolean }[]): string {
	let output = '';
	let afterBreak = false;
	for (const part of parts) {
		if (part.hardBreak) {
			output = output.replace(/[ \t]+$/, '') + DEFAULT_BLOCK_SEPARATOR_POLICY.hardBreakMarker;
		} else {
			let value = afterBreak ? part.value.replace(/^[ \t]+/, '') : part.value;
			if (/[ \t]$/.test(output) && /^[ \t]/.test(value)) {
				output = output.replace(/[ \t]+$/, ' ');
				value = value.replace(/^[ \t]+/, '');
			}
			output += value;
		}
		afterBreak = part.hardBreak;
	}
	return output;
}

/** Keep authored separators outside Markdown delimiters and link labels. */
export function preserveInlineBoundaryWhitespace(value: string, render: (content: string) => string): string {
	const content = value.trim();
	if (content === '') return value + render('');
	const start = value.indexOf(content);
	return value.slice(0, start) + render(content) + value.slice(start + content.length);
}
