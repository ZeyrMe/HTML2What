import { collectLinkTargets, takeMarkdownAnchor } from '../anchors';
/**
 * RFC-5202 Story B — the Profile-based CommonMark renderer.
 *
 * A DOM-free, read-only visitor over a `ValidatedDocumentProfile` that
 * renders strict CommonMark only (no GFM extensions): no pipe tables, no
 * task lists, no strikethrough, no math or footnote syntax. Per the
 * RFC-5201 capability matrix (`exporters/capabilities/built-in.ts`,
 * `commonmark` column), behaviors CommonMark cannot represent take a
 * declared, readable fallback and are reported as queryable degradations:
 *
 * - `table` / `mathBlock` → raw HTML block (CommonMark explicitly allows
 *   raw HTML blocks), strategy `html-passthrough`, capability `unsupported`;
 * - `mathInline` → raw inline HTML, strategy `html-passthrough`;
 * - `delete` → plain text (no strikethrough in CommonMark), strategy
 *   `plain-text`, capability `unsupported`;
 * - `footnoteRef` → bracketed plain text, strategy `plain-text`,
 *   capability `unsupported`; definitions follow as readable numbered paragraphs;
 * - `figure` → children then caption paragraph, strategy `plain-text`;
 * - `callout` → blockquote with the kind as a bold title, strategy
 *   `plain-text`;
 * - `unknownBlock` / `unknownInline` → children rendered in place (the
 *   Profile degradation nodes carry no raw markup to pass through),
 *   strategy `plain-text`.
 *
 * Every rendering decision routes through the flavor-neutral Story A
 * primitives (`./primitives`): fences via `renderFencedCodeBlock`, escaping
 * via `escapeMarkdownText` with this flavor's injected policy, code spans,
 * list indentation, link destination/title formatting, and block
 * separation. No flavor conditional lives in the primitives and none is
 * added here for other flavors — GFM arrives as its own Story C strategy.
 *
 * Every `ProfileNodeKind` is handled by an exhaustive switch whose default
 * branch is gated on a local `assertNeverRenderer` (the `profile/nodes`
 * helper cannot be runtime-imported across the exporter boundary), so a
 * new Profile kind is a compile error here.
 *
 * Module constraints (RFC-2301 / RFC-5202 boundary):
 * - DOM-free: no DOM imports, no host globals; `profile/*` references are
 *   type-only; runtime imports are sibling modules inside `exporters/`
 *   (`./primitives`, the shared HTML escaping table) only.
 * - Read-only: the profile tree is only ever read, never mutated.
 * - No module-level mutable state: all accumulators live on a per-call
 *   renderer instance, so concurrent render calls cannot interfere.
 */

import type {
	ProfileInlineNode,
	ProfileLinkNode,
	ProfileListNode,
	ProfileNode,
	ProfileNodeKind,
	ProfileTableNode,
	ProfileUnknownInlineNode
} from '../../profile/nodes';
import type { ValidatedDocumentProfile } from '../contracts';
import type {
	ExportCapabilityEntry,
	ExportDegradation,
	ExportDiagnostic
} from '../contracts';
import { escapeHtmlText } from '../html/escaping';
import {
	collapseWhitespace,
	escapeHtmlTagOpenBrackets,
	escapeMarkdownText,
	normalizeAttributeNewlines,
	formatLinkDestination,
	formatLinkTitle,
	renderMarkdownListItem,
	listItemPrefix,
	joinBlocks,
	trimInline,
	joinInlineParts,
	preserveInlineBoundaryWhitespace,
	renderCodeSpan,
	renderFencedCodeBlock,
	type EscapeRule
} from './primitives';

/**
 * The CommonMark text-escape policy, injected into the shared
 * `escapeMarkdownText` primitive. Declaration order matters: the backslash
 * rule runs first so later rules do not escape the backslashes this table
 * itself introduces. The set covers every ASCII punctuation sequence that
 * would otherwise open a CommonMark construct in plain text: emphasis /
 * strong markers, code-span delimiters, link/image brackets, and `!`
 * immediately before a bracket. Line-start constructs (`#`, `-`, `+`, `>`
 * setext/list/quote openers) are handled on the assembled line by
 * {@link escapeLineStarts}, because line starts only exist after inline
 * assembly. `<` follows the shared tag-opening rule (issue #285): only a
 * `<` that opens an HTML tag is escaped, so email/URL autolinks stay live.
 */
const COMMONMARK_TEXT_ESCAPE_RULES: readonly EscapeRule[] = Object.freeze([
	[/\\/g, '\\\\'],
	[/[*_]/g, '\\$&'],
	[/`/g, '\\`'],
	[/[[\]]/g, '\\$&'],
	[/!(?=\[)/g, '\\!']
] as const);

/** Escape plain text with the CommonMark policy (rules + `<` tag rule). */
function escapeCommonMarkText(value: string): string {
	return escapeHtmlTagOpenBrackets(escapeMarkdownText(value, { rules: COMMONMARK_TEXT_ESCAPE_RULES }));
}

/**
 * Escape block-level line starters so a text line cannot open a construct:
 * a leading `#` (ATX heading), `-`/`+` (bullet), `>` (blockquote), `=`
 * (setext underline) or `N.`/`N)` (ordered-list marker). Applied to fully
 * assembled block text, after inline normalization.
 */
function escapeLineStarts(value: string): string {
	return value
		.split('\n')
		.map(line =>
			line
				.replace(/^([#=+\->])/, '\\$1')
				.replace(/^(\d+)([.)])/, '$1\\$2')
		)
		.join('\n');
}

/**
 * Closed set of stable diagnostic codes this renderer emits (RFC-3301
 * catalog membership for exporter-domain codes is pending; these codes are
 * the renderer's declared stable strings until then).
 */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A `listItem` reached a block slot outside a list (validator-rejected shape). */
	unsupportedKind: 'commonmark/unsupported-kind',
	/** An `unknownBlock` node was rendered via its children. */
	unknownBlock: 'commonmark/unknown-block-fallback',
	/** An `unknownInline` node was rendered via its children. */
	unknownInline: 'commonmark/unknown-inline-fallback',
	/** A table was emitted as a raw HTML block. */
	tableHtmlFallback: 'commonmark/table-html-fallback',
	/** Display math was emitted as a raw HTML block. */
	mathBlockHtmlFallback: 'commonmark/math-block-html-fallback',
	/** Inline math was emitted as raw inline HTML. */
	mathInlineHtmlFallback: 'commonmark/math-inline-html-fallback',
	/** Deleted text lost its strikethrough semantics. */
	deletePlainText: 'commonmark/delete-plain-text',
	/** A subscript was emitted as raw inline HTML. */
	subscriptHtmlFallback: 'commonmark/subscript-html-fallback',
	/** A superscript was emitted as raw inline HTML. */
	superscriptHtmlFallback: 'commonmark/superscript-html-fallback',
	/** A footnote reference degraded to bracketed plain text. */
	footnoteRefPlainText: 'commonmark/footnote-ref-plain-text',
	/** A figure degraded to children plus a caption paragraph. */
	figurePlainText: 'commonmark/figure-plain-text',
	/** A callout degraded to a blockquote with a bold title. */
	calloutBlockquote: 'commonmark/callout-blockquote',
	/** A video degraded to a link to its first admissible source URL. */
	mediaLinkFallback: 'commonmark/media-link-fallback'
} as const);

/**
 * Capability level per degraded kind, pinned to the RFC-5201 matrix's
 * `commonmark` column: `unsupported` for behaviors with no CommonMark
 * representation (table, math, delete, footnoteRef), `approximate` for
 * readable structural fallbacks (unknown nodes, figure, callout).
 */
const DEGRADED_KIND_LEVEL: Readonly<Record<string, 'approximate' | 'unsupported'>> = Object.freeze({
	unknownBlock: 'approximate',
	unknownInline: 'approximate',
	table: 'unsupported',
	mathBlock: 'unsupported',
	mathInline: 'unsupported',
	subscript: 'unsupported',
	superscript: 'unsupported',
	delete: 'unsupported',
	footnoteRef: 'unsupported',
	figure: 'approximate',
	callout: 'approximate',
	listItem: 'approximate',
	media: 'approximate'
} as const);

/** Fallback strategy recorded per degraded kind, matching the matrix claims. */
const DEGRADED_KIND_STRATEGY: Readonly<
	Record<string, 'plain-text' | 'html-passthrough'>
> = Object.freeze({
	unknownBlock: 'plain-text',
	unknownInline: 'plain-text',
	table: 'html-passthrough',
	mathBlock: 'html-passthrough',
	mathInline: 'html-passthrough',
	subscript: 'html-passthrough',
	superscript: 'html-passthrough',
	delete: 'plain-text',
	footnoteRef: 'plain-text',
	figure: 'plain-text',
	callout: 'plain-text',
	listItem: 'plain-text',
	media: 'plain-text'
} as const);

/** Aggregate result of one render call; consumed by the exporter wrapper. */
export interface CommonMarkRenderResult {
	readonly output: string;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: readonly ExportCapabilityEntry[];
	readonly degradations: readonly ExportDegradation[];
}

/**
 * Exhaustiveness gate for the renderer's kind switches; mirrors
 * `assertNeverProfileNode`, which cannot be runtime-imported across the
 * exporter boundary.
 */
function assertNeverRenderer(value: never): never {
	throw new Error(
		`Unhandled ProfileNode value reached the CommonMark renderer: ${JSON.stringify(value)}`
	);
}

/**
 * Sanitize a code-block language into a safe CommonMark info string: the
 * language is a Profile semantic token, so anything outside the common
 * language-token alphabet is dropped rather than emitted raw.
 */
function sanitizeLanguage(language: string): string {
	return language.replace(/[^A-Za-z0-9_+.#-]/g, '');
}

/** Capitalize a closed-set callout kind for the bold fallback title. */
function calloutTitle(kind: string): string {
	return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * Render the content tree of a validated profile into strict CommonMark.
 * Read-only with respect to the profile; returns the output plus queryable
 * diagnostics, per-kind capabilities and degradations. Pure and total: the
 * same profile always yields the same frozen result.
 */
export function renderProfileCommonMark(profile: ValidatedDocumentProfile): CommonMarkRenderResult {
	const renderer = new CommonMarkProfileRenderer();
	const output = renderer.renderRoot(profile);
	return renderer.finish(output);
}

/** Per-call renderer state: output assembly plus queryable bookkeeping. */
class CommonMarkProfileRenderer {
	private readonly linkTargets = new Set<string>();
	private readonly footnoteLabels = new Map<string, string>();
	private readonly diagnostics: ExportDiagnostic[] = [];
	private readonly kindCounts = new Map<ProfileNodeKind, number>();
	private readonly degradationCounts = new Map<ProfileNodeKind, number>();

	/** Render the root `content` node (`document` kind expected). */
	renderRoot(profile: ValidatedDocumentProfile): string {
		for (const id of collectLinkTargets(profile)) this.linkTargets.add(id);
		for (const definition of profile.footnotes ?? []) {
			this.footnoteLabels.set(definition.id, definition.label ?? definition.id);
		}
		const body = this.visitBlock(profile.content, '/content');
		const definitions = (profile.footnotes ?? []).map((definition, index) => {
			const label = escapeCommonMarkText(definition.label ?? definition.id);
			const content = joinBlocks(definition.content.map((node, childIndex) =>
				this.visitBlock(node, `/footnotes/${index}/content/${childIndex}`)));
			return joinBlocks([`[${label}]`, content]);
		});
		return joinBlocks([body, ...definitions]);
	}

	/** Freeze the per-call accumulators into the aggregate result. */
	finish(output: string): CommonMarkRenderResult {
		const capabilities: ExportCapabilityEntry[] = [];
		for (const kind of [...this.kindCounts.keys()].sort()) {
			const count = this.kindCounts.get(kind);
			if (count !== undefined) {
				capabilities.push({
					kind,
					level: this.degradationCounts.has(kind) ? this.levelFor(kind) : 'exact',
					count
				});
			}
		}
		const degradations: ExportDegradation[] = [];
		for (const kind of [...this.degradationCounts.keys()].sort()) {
			const count = this.degradationCounts.get(kind);
			if (count !== undefined) {
				degradations.push({ kind, strategy: this.strategyFor(kind), count });
			}
		}
		return Object.freeze({
			output,
			diagnostics: Object.freeze(
				this.diagnostics.map(diagnostic => Object.freeze({ ...diagnostic }))
			),
			capabilities: Object.freeze(capabilities.map(entry => Object.freeze({ ...entry }))),
			degradations: Object.freeze(degradations.map(entry => Object.freeze({ ...entry })))
		});
	}

	private levelFor(kind: ProfileNodeKind): 'approximate' | 'unsupported' {
		return DEGRADED_KIND_LEVEL[kind] ?? 'approximate';
	}

	private strategyFor(kind: ProfileNodeKind): 'plain-text' | 'html-passthrough' {
		return DEGRADED_KIND_STRATEGY[kind] ?? 'plain-text';
	}

	/** Count a visited node; every visited kind appears in the summary. */
	private count(kind: ProfileNodeKind): void {
		this.kindCounts.set(kind, (this.kindCounts.get(kind) ?? 0) + 1);
	}

	/** Record an explicit degradation plus a per-node diagnostic. Never silent. */
	private degrade(kind: ProfileNodeKind, code: string, path: string): void {
		this.degradationCounts.set(kind, (this.degradationCounts.get(kind) ?? 0) + 1);
		this.diagnostics.push({ code, path });
	}

	// -- Block-level visitor -------------------------------------------------

	/**
	 * Render one node in a block slot. Inline nodes in a block slot are
	 * rendered inline so no text is dropped.
	 */
	private visitBlock(node: ProfileNode, path: string): string {
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'commonmark/internal-link-anchor-html', path);
			return anchor + "\n\n" + this.visitBlock(node, path);
		}
		if (isInlineNode(node)) {
			return escapeLineStarts(trimInline(this.visitInline(node, path)));
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'document':
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'paragraph':
				return escapeLineStarts(
					trimInline(this.visitInlineChildren(node.children, path))
				);
			case 'heading':
				return `${'#'.repeat(node.level)} ${escapeLineStarts(
					trimInline(this.visitInlineChildren(node.children, path))
				)}`;
			case 'thematicBreak':
				return '---';
			case 'blockquote':
				return this.prefixQuoteLines(
					joinBlocks(
						node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
					)
				);
			case 'list':
				return this.visitList(node, path);
			case 'listItem':
				// Only reachable outside a list (a shape the RFC-3103 validator
				// rejects); render children so nothing is dropped.
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'codeBlock':
				return renderFencedCodeBlock(node.value, sanitizeLanguage(node.language ?? ''));
			case 'mathBlock':
				// No CommonMark math: raw HTML block (allowed by the spec), with
				// the TeX source kept as escaped character data.
				this.degrade(node.kind, DIAGNOSTIC_CODES.mathBlockHtmlFallback, path);
				return ['<div class="math-display">', escapeHtmlText(node.value), '</div>'].join('\n');
			case 'table':
				return this.visitTable(node, path);
			case 'figure':
				this.degrade(node.kind, DIAGNOSTIC_CODES.figurePlainText, path);
				return this.visitFigure(node, path);
			case 'media':
				// No CommonMark video syntax: the player degrades to a link to
				// the first source URL so the media stays reachable.
				this.degrade(node.kind, DIAGNOSTIC_CODES.mediaLinkFallback, path);
				return this.visitMedia(node, path);
			case 'callout':
				this.degrade(node.kind, DIAGNOSTIC_CODES.calloutBlockquote, path);
				return this.visitCallout(node, path);
			case 'unknownBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownBlock, path);
				return this.visitLooseChildren(node.children, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/**
	 * Render a list through the shared list primitives: `- ` bullets /
	 * `N. ` numbers, continuation lines joined with one indentation unit,
	 * nesting depth carried per enclosing list.
	 */

	private visitList(node: ProfileListNode, path: string): string {
		return node.items.map((item, index) => {
			this.count(item.kind);
			const children = item.children;
			const blocks = children.map((child, childIndex) => ({
				text: this.visitBlock(child, `${path}/items/${index}/children/${childIndex}`),
				isList: child.kind === 'list'
			}));
			if (item.checked !== undefined) {
				const state = '\\[' + (item.checked ? 'x' : ' ') + '\\] ';
				if (blocks[0] === undefined) blocks.push({ text: state.trimEnd(), isList: false });
				else blocks[0].text = state + blocks[0].text;
			}
			const marker = listItemPrefix({ ordered: node.ordered, ordinal: (node.start ?? 1) + index, depth: 0 });
			return renderMarkdownListItem(marker, blocks);
		}).join('\n');
	}

	/**
	 * A table as a raw CommonMark HTML block (pipe tables are a GFM
	 * extension and must not leak). Cells use the plain-text projection of
	 * their inline content, HTML-escaped at the point of emission.
	 */
	private visitTable(node: ProfileTableNode, path: string): string {
		this.degrade(node.kind, DIAGNOSTIC_CODES.tableHtmlFallback, path);
		const lines: string[] = ['<table>', '  <thead>', '    <tr>'];
		for (const [index, cell] of node.header.entries()) {
			lines.push(`      <th>${this.htmlCell(cell, `${path}/header/${index}`)}</th>`);
		}
		lines.push('    </tr>', '  </thead>');
		if (node.rows.length > 0) {
			lines.push('  <tbody>');
			for (const [rowIndex, row] of node.rows.entries()) {
				lines.push('    <tr>');
				for (const [cellIndex, cell] of row.entries()) {
					lines.push(`      <td>${this.htmlCell(cell, `${path}/rows/${rowIndex}/${cellIndex}`)}</td>`);
				}
				lines.push('    </tr>');
			}
			lines.push('  </tbody>');
		}
		lines.push('</table>');
		return lines.join('\n');
	}

	/** One HTML cell: the plain-text projection of the cell's inline run. */
	private htmlCell(cell: readonly ProfileInlineNode[], path: string): string {
		return escapeHtmlText(collapseWhitespace(this.plainInlineChildren(cell, path)));
	}

	/** A figure as plain text: children in order, then the caption paragraph. */
	private visitFigure(
		node: Extract<ProfileNode, { kind: 'figure' }>,
		path: string
	): string {
		const blocks = node.children.map((child, index) =>
			this.visitBlock(child, `${path}/children/${index}`)
		);
		const caption =
			node.caption === undefined
				? ''
				: escapeLineStarts(
						trimInline(this.visitInlineChildren(node.caption, `${path}/caption`))
					);
		return joinBlocks([...blocks, caption]);
	}

	/** A video as a link to its first source URL (CommonMark has no media). */
	private visitMedia(
		node: Extract<ProfileNode, { kind: 'media' }>,
		path: string
	): string {
		const first = node.sources[0];
		if (first === undefined) {
			return '[video]';
		}
		const destination = formatLinkDestination(first.src);
		return `[video](${destination})`;
	}

	/** A callout as a blockquote whose first line is the bold kind title. */
	private visitCallout(
		node: Extract<ProfileNode, { kind: 'callout' }>,
		path: string
	): string {
		const body = joinBlocks(
			node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
		);
		const title = escapeCommonMarkText(collapseWhitespace(node.title ?? calloutTitle(node.calloutKind)));
		return this.prefixQuoteLines(body.length > 0 ? `**${title}**\n\n${body}` : `**${title}**`);
	}

	// -- Inline-level visitor ------------------------------------------------

	/** Render one node in an inline slot (the inline closed set). */
	private visitInline(node: ProfileInlineNode, path: string): string {
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'commonmark/internal-link-anchor-html', path);
			return anchor + this.visitInline(node, path);
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'text':
				return escapeCommonMarkText(collapseWhitespace(node.value));
			case 'emphasis':
				return this.wrapInline(node.children, '*', path);
			case 'strong':
				return this.wrapInline(node.children, '**', path);
			case 'delete':
				// No strikethrough in CommonMark: children survive as plain
				// inline content, the loss is recorded.
				this.degrade(node.kind, DIAGNOSTIC_CODES.deletePlainText, path);
				return this.visitInlineChildren(node.children, path);
			case 'subscript':
				// No subscript syntax in CommonMark: raw inline HTML
				// (spec-legal) with children rendered through the normal inline
				// renderer, while the loss is recorded.
				this.degrade(node.kind, DIAGNOSTIC_CODES.subscriptHtmlFallback, path);
				return `<sub>${this.visitInlineChildren(node.children, path)}</sub>`;
			case 'superscript':
				// No superscript syntax in CommonMark: raw inline HTML with
				// children rendered through the normal inline renderer.
				this.degrade(node.kind, DIAGNOSTIC_CODES.superscriptHtmlFallback, path);
				return `<sup>${this.visitInlineChildren(node.children, path)}</sup>`;
			case 'codeInline':
				return renderCodeSpan(node.value);
			case 'mathInline':
				// No CommonMark inline math: raw inline HTML (spec-legal) with
				// the TeX source kept as escaped character data.
				this.degrade(node.kind, DIAGNOSTIC_CODES.mathInlineHtmlFallback, path);
				return `<span class="math-inline">${escapeHtmlText(node.value)}</span>`;
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return `![${escapeCommonMarkText(normalizeAttributeNewlines(node.alt ?? ''))}](${formatLinkDestination(
					node.src
				)}${formatLinkTitle(node.title ?? null)})`;
			case 'break':
				return '  \n';
			case 'footnoteRef':
				// No footnote syntax in CommonMark: the reference degrades to
				// bracketed text paired with the appended readable definitions.
				this.degrade(node.kind, DIAGNOSTIC_CODES.footnoteRefPlainText, path);
				return `[${escapeCommonMarkText(this.footnoteLabels.get(node.reference) ?? node.reference)}]`;
			case 'unknownInline':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownInline, path);
				return this.visitLooseInlineChildren(node, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/** Render inline children in order. */
	private visitInlineChildren(children: readonly ProfileInlineNode[], path: string): string {
		return joinInlineParts(children.map((child, index) => ({
			value: this.visitInline(child, `${path}/children/${index}`),
			hardBreak: child.kind === 'break'
		})));
	}

	/** Wrap normalized inline children in a paired delimiter. */
	private wrapInline(
		children: readonly ProfileInlineNode[],
		delimiter: string,
		path: string
	): string {
		return preserveInlineBoundaryWhitespace(this.visitInlineChildren(children, path), content => {
			const inner = trimInline(content);
			return inner === '' ? '' : `${delimiter}${inner}${delimiter}`;
		});
	}

	private renderLink(node: ProfileLinkNode, path: string): string {
		const destination = formatLinkDestination(node.href);
		const title = formatLinkTitle(node.title ?? null);
		return preserveInlineBoundaryWhitespace(this.visitInlineChildren(node.children, path), content =>
			`[${trimInline(content)}](${destination}${title})`);
	}

	// -- Degradation-node loose children --------------------------------------

	/**
	 * Render the loose child union of a degradation node in a block slot:
	 * block children keep block separation, inline children are assembled
	 * into one paragraph. Nothing is dropped.
	 */
	private visitLooseChildren(children: readonly ProfileNode[], path: string): string {
		const blocks: string[] = [];
		let inlineRun = '';
		const flushInline = (): void => {
			const inline = escapeLineStarts(trimInline(inlineRun));
			if (inline.length > 0) blocks.push(inline);
			inlineRun = '';
		};
		for (const [index, child] of children.entries()) {
			if (isInlineNode(child)) {
				inlineRun += this.visitInline(child, `${path}/children/${index}`);
			} else {
				flushInline();
				blocks.push(this.visitBlock(child, `${path}/children/${index}`));
			}
		}
		flushInline();
		return joinBlocks(blocks);
	}

	/**
	 * Render the loose children of an `unknownInline` node inside an inline
	 * run: inline children join the run, block children are spliced in with
	 * block separation so no nested content is dropped.
	 */
	private visitLooseInlineChildren(node: ProfileUnknownInlineNode, path: string): string {
		let parts = '';
		for (const [index, child] of node.children.entries()) {
			if (isInlineNode(child)) {
				parts += this.visitInline(child, `${path}/children/${index}`);
			} else {
				const block = this.visitBlock(child, `${path}/children/${index}`);
				if (block.length > 0) parts += `\n\n${block}\n\n`;
			}
		}
		return parts;
	}

	/**
	 * Plain-text projection of an inline run (used inside the raw-HTML table
	 * fallback, where markdown emphasis delimiters would be literal text):
	 * text and leaf values survive, containers flatten to their children.
	 */
	private plainInlineChildren(children: readonly ProfileNode[], path: string): string {
		let out = '';
		for (const [index, child] of children.entries()) {
			out += isInlineNode(child)
				? this.plainInline(child, `${path}/children/${index}`)
				: this.plainBlock(child, `${path}/children/${index}`);
		}
		return out;
	}

	private plainInline(node: ProfileInlineNode, path: string): string {
		switch (node.kind) {
			case 'text':
				return collapseWhitespace(node.value);
			case 'codeInline':
			case 'mathInline':
				return collapseWhitespace(node.value);
			case 'image':
				return collapseWhitespace(node.alt ?? '');
			case 'break':
				return ' ';
			case 'footnoteRef':
				return collapseWhitespace(node.reference);
			case 'emphasis':
			case 'strong':
			case 'delete':
			case 'subscript':
			case 'superscript':
			case 'link':
			case 'unknownInline':
				return this.plainInlineChildren(node.children, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/**
	 * Plain-text projection of one block node for the same fallback: every
	 * container flattens to its children's projection, leaves to their value
	 * (or nothing, for thematic breaks). Exhaustive by kind.
	 */
	private plainBlock(node: ProfileNode, path: string): string {
		switch (node.kind) {
			case 'codeBlock':
			case 'mathBlock':
				return collapseWhitespace(node.value);
			case 'table': {
				const rows = [node.header, ...node.rows];
				return rows
					.map((row, rowIndex) =>
							row
								.map((cell, cellIndex) =>
										this.plainInlineChildren(cell, `${path}/rows/${rowIndex}/${cellIndex}`)
								)
							.join(' ')
					)
					.join(' ');
			}
			case 'figure':
				return this.plainInlineChildren(node.caption ?? [], `${path}/caption`);
			case 'thematicBreak':
				return '';
			case 'document':
			case 'blockquote':
			case 'unknownBlock':
				return this.plainInlineChildren(node.children, path);
			case 'list':
				return node.items
					.map((item, index) => this.plainBlock(item, `${path}/items/${index}`))
					.join(' ');
			case 'listItem':
				return this.plainInlineChildren(node.children, path);
			case 'callout':
				return this.plainInlineChildren(node.children, path);
			case 'media': {
				const first = node.sources[0];
				return first === undefined ? '' : `[video: ${first.src}]`;
			}
			case 'paragraph':
			case 'heading':
				return this.plainInlineChildren(node.children, path);
			case 'text':
			case 'emphasis':
			case 'strong':
			case 'delete':
			case 'subscript':
			case 'superscript':
			case 'codeInline':
			case 'mathInline':
			case 'link':
			case 'image':
			case 'break':
			case 'footnoteRef':
			case 'unknownInline':
				return this.plainInline(node, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	private prefixQuoteLines(block: string): string {
		if (block.length === 0) return '';
		return block
			.split('\n')
			.map(line => (line.length > 0 ? `> ${line}` : '>'))
			.join('\n');
	}
}

/**
 * Type-level membership test for the inline closed set, used to dispatch the
 * loose child unions of degradation nodes; block kinds in those slots fall
 * through to the block visitor. The switch covers every inline kind
 * explicitly so a new Profile kind forces a decision here.
 */
function isInlineNode(node: ProfileNode): node is ProfileInlineNode {
	switch (node.kind) {
		case 'text':
		case 'emphasis':
		case 'strong':
		case 'delete':
		case 'subscript':
		case 'superscript':
		case 'codeInline':
		case 'mathInline':
		case 'link':
		case 'image':
		case 'break':
		case 'footnoteRef':
		case 'unknownInline':
			return true;
		default:
			return false;
	}
}
