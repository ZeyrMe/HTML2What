import { collectLinkTargets, takeMarkdownAnchor } from '../anchors';
/**
 * RFC-5202 Story C — the Profile-based GFM renderer.
 *
 * A DOM-free, read-only visitor over a `ValidatedDocumentProfile` that
 * renders GitHub Flavored Markdown: everything CommonMark renders, plus the
 * four GFM extensions (pipe tables, task lists, strikethrough, autolinks)
 * and GFM alerts for callouts. It shares only the flavor-neutral Story A
 * primitives (`../commonmark/primitives`) and the shared HTML escaping
 * table with the CommonMark renderer (`../commonmark/renderer` is never
 * imported and never modified — module-level independence per the Story C
 * acceptance).
 *
 * Capability / degradation contract (RFC-5201 matrix, `gfm` column):
 * - `table` → native pipe table; `approximate` because Profile cells are a
 *   single inline run (block cell content flattens) and the Profile carries
 *   no column alignment or spans, diagnostic `gfm/table-pipe-approximation`;
 * - `delete` → native `~~…~~`, exact, no degradation;
 * - `listItem` with a leading literal task marker → native GFM task item,
 *   exact (the marker round-trips; see `./strategy`);
 * - `link` whose label equals its href → native autolink form, exact;
 * - `callout` → native GFM alert `> [!KIND]`; `approximate` because folding
 *   state is expanded; custom titles remain readable, diagnostic
 *   `gfm/callout-alert-approximation`;
 * - `mathBlock` / `mathInline` → raw HTML (GFM has no math syntax),
 *   `unsupported`, strategy `html-passthrough`;
 * - `footnoteRef` → bracketed plain text (footnotes are a GitHub extension
 *   beyond the GFM spec), `approximate`, strategy `plain-text`;
 * - `figure` → children then caption paragraph, `approximate`;
 * - `unknownBlock` / `unknownInline` → children in place, `approximate`.
 *
 * Module constraints mirror the CommonMark renderer: DOM-free with
 * `profile/*` type-only; read-only over the profile (task-marker stripping
 * builds fresh frozen arrays, it never mutates input nodes); per-call
 * renderer state so concurrent renders cannot interfere; every kind switch
 * is exhaustive behind a local `assertNeverRenderer`.
 */

import type {
	ProfileInlineNode,
	ProfileLinkNode,
	ProfileListNode,
	ProfileNode,
	ProfileNodeKind,
	ProfileParagraphNode,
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
	escapeTableCellPipes,
	formatLinkDestination,
	formatLinkTitle,
	renderMarkdownListItem,
	listItemPrefix,
	joinBlocks,
	trimInline,
	joinInlineParts,
	preserveInlineBoundaryWhitespace,
	renderCodeSpan,
	renderFencedCodeBlock
} from '../commonmark/primitives';
import {
	GFM_TEXT_ESCAPE_RULES,
	formatGfmAutolink,
	matchTaskMarker,
	renderGfmAlertTag,
	renderPipeTable,
	renderTaskMarker
} from './strategy';

/** Escape plain text with the GFM policy (CommonMark rules plus `~`). */
function escapeGfmText(value: string): string {
	return escapeHtmlTagOpenBrackets(escapeMarkdownText(value, { rules: GFM_TEXT_ESCAPE_RULES }));
}

/**
 * Escape block-level line starters so a text line cannot open a construct
 * (`#`, `-`, `+`, `>`, `=`, `N.`/`N)`), identical to the CommonMark policy:
 * line starts only exist after inline assembly.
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

/** Stable diagnostic codes this renderer emits (declared stable strings). */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A `listItem` reached a block slot outside a list (validator-rejected shape). */
	unsupportedKind: 'gfm/unsupported-kind',
	/** An `unknownBlock` node was rendered via its children. */
	unknownBlock: 'gfm/unknown-block-fallback',
	/** An `unknownInline` node was rendered via its children. */
	unknownInline: 'gfm/unknown-inline-fallback',
	/** A table was rendered as a pipe table with inline-only cells. */
	tablePipeApproximation: 'gfm/table-pipe-approximation',
	/** Display math was emitted as a raw HTML block. */
	mathBlockHtmlFallback: 'gfm/math-block-html-fallback',
	/** Inline math was emitted as raw inline HTML. */
	mathInlineHtmlFallback: 'gfm/math-inline-html-fallback',
	/** A footnote reference degraded to bracketed plain text. */
	footnoteRefPlainText: 'gfm/footnote-ref-plain-text',
	/** A subscript was emitted as raw inline HTML. */
	subscriptHtmlFallback: 'gfm/subscript-html-fallback',
	/** A superscript was emitted as raw inline HTML. */
	superscriptHtmlFallback: 'gfm/superscript-html-fallback',
	/** A figure degraded to children plus a caption paragraph. */
	figurePlainText: 'gfm/figure-plain-text',
	/** A callout became a GFM alert; folding state is expanded while the title remains readable. */
	calloutAlertApproximation: 'gfm/callout-alert-approximation',
	/** A video degraded to a link to its first admissible source URL. */
	mediaLinkFallback: 'gfm/media-link-fallback'
} as const);

/** Capability level per degraded kind, pinned to the matrix `gfm` column. */
const DEGRADED_KIND_LEVEL: Readonly<Record<string, 'approximate' | 'unsupported'>> = Object.freeze({
	unknownBlock: 'approximate',
	unknownInline: 'approximate',
	table: 'approximate',
	mathBlock: 'unsupported',
	mathInline: 'unsupported',
	subscript: 'unsupported',
	superscript: 'unsupported',
	footnoteRef: 'approximate',
	figure: 'approximate',
	callout: 'approximate',
	listItem: 'approximate',
	media: 'approximate'
} as const);

/** Fallback strategy recorded per degraded kind (closed RFC-3201 set). */
const DEGRADED_KIND_STRATEGY: Readonly<
	Record<string, 'plain-text' | 'html-passthrough'>
> = Object.freeze({
	unknownBlock: 'plain-text',
	unknownInline: 'plain-text',
	table: 'plain-text',
	mathBlock: 'html-passthrough',
	mathInline: 'html-passthrough',
	subscript: 'html-passthrough',
	superscript: 'html-passthrough',
	footnoteRef: 'plain-text',
	figure: 'plain-text',
	callout: 'plain-text',
	listItem: 'plain-text',
	media: 'plain-text'
} as const);

/** Aggregate result of one render call; consumed by the exporter wrapper. */
export interface GfmRenderResult {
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
		`Unhandled ProfileNode value reached the GFM renderer: ${JSON.stringify(value)}`
	);
}

/** Sanitize a code-block language into a safe info string (semantic token). */
function sanitizeLanguage(language: string): string {
	return language.replace(/[^A-Za-z0-9_+.#-]/g, '');
}

/**
 * Split a leading literal task marker off a list item's children, returning
 * the marker state plus an equivalent frozen children array with the marker
 * removed from the first paragraph's first text run. Read-only: the input
 * nodes and arrays are never touched; only fresh frozen wrappers are built.
 * Returns `null` when the item carries no task marker.
 */
function splitTaskMarker(
	children: readonly ProfileNode[]
): { readonly checked: boolean; readonly children: readonly ProfileNode[] } | null {
	const first = children[0];
	if (first === undefined || first.kind !== 'paragraph') return null;
	const paragraph: ProfileParagraphNode = first;
	const firstInline = paragraph.children[0];
	if (firstInline === undefined || firstInline.kind !== 'text') return null;
	const firstText = firstInline;
	const match = matchTaskMarker(firstText.value);
	if (match === null) return null;
	const rest = firstText.value.slice(4);
	const restChildren: ProfileInlineNode[] = rest.length > 0
		? [Object.freeze({ ...firstText, value: rest }), ...paragraph.children.slice(1)]
		: paragraph.children.slice(1);
	const restBlocks: ProfileNode[] = restChildren.length > 0
		? [Object.freeze({ ...paragraph, children: Object.freeze(restChildren) }), ...children.slice(1)]
		: children.slice(1);
	return { checked: match.checked, children: Object.freeze(restBlocks) };
}

/**
 * Render the content tree of a validated profile into GFM. Read-only with
 * respect to the profile; pure and total.
 */
export function renderProfileGfm(profile: ValidatedDocumentProfile): GfmRenderResult {
	const renderer = new GfmProfileRenderer();
	const output = renderer.renderRoot(profile);
	return renderer.finish(output);
}

/** Per-call renderer state: output assembly plus queryable bookkeeping. */
class GfmProfileRenderer {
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
			const label = escapeGfmText(definition.label ?? definition.id);
			const content = joinBlocks(definition.content.map((node, childIndex) =>
				this.visitBlock(node, `/footnotes/${index}/content/${childIndex}`)));
			return joinBlocks([`[${label}]`, content]);
		});
		return joinBlocks([body, ...definitions]);
	}

	/** Freeze the per-call accumulators into the aggregate result. */
	finish(output: string): GfmRenderResult {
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

	private count(kind: ProfileNodeKind): void {
		this.kindCounts.set(kind, (this.kindCounts.get(kind) ?? 0) + 1);
	}

	private degrade(kind: ProfileNodeKind, code: string, path: string): void {
		this.degradationCounts.set(kind, (this.degradationCounts.get(kind) ?? 0) + 1);
		this.diagnostics.push({ code, path });
	}

	// -- Block-level visitor -------------------------------------------------

	private visitBlock(node: ProfileNode, path: string): string {
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'gfm/internal-link-anchor-html', path);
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
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'codeBlock':
				return renderFencedCodeBlock(node.value, sanitizeLanguage(node.language ?? ''));
			case 'mathBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.mathBlockHtmlFallback, path);
				return ['<div class="math-display">', escapeHtmlText(node.value), '</div>'].join('\n');
			case 'table':
				return this.visitTable(node, path);
			case 'figure':
				this.degrade(node.kind, DIAGNOSTIC_CODES.figurePlainText, path);
				return this.visitFigure(node, path);
			case 'media':
				// No GFM video syntax: the player degrades to a link to the
				// first source URL so the media stays reachable.
				this.degrade(node.kind, DIAGNOSTIC_CODES.mediaLinkFallback, path);
				return this.visitMedia(node, path);
			case 'callout':
				this.degrade(node.kind, DIAGNOSTIC_CODES.calloutAlertApproximation, path);
				return this.visitCallout(node, path);
			case 'unknownBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownBlock, path);
				return this.visitLooseChildren(node.children, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/**
	 * Render a list through the shared list primitives. GFM task items: an
	 * item whose first text run begins with a literal `[ ] `/`[x] ` marker
	 * (the Profile has no checkbox state — the marker survives as text
	 * upstream) is re-emitted as a native task item, marker stripped from
	 * the content and re-attached after the list marker.
	 */

	private visitList(node: ProfileListNode, path: string): string {
		return node.items.map((item, index) => {
			this.count(item.kind);
			const task = splitTaskMarker(item.children);
			const children = task === null ? item.children : task.children;
			const blocks = children.map((child, childIndex) => ({
				text: this.visitBlock(child, `${path}/items/${index}/children/${childIndex}`),
				isList: child.kind === 'list'
			}));
			const marker = listItemPrefix({ ordered: node.ordered, ordinal: (node.start ?? 1) + index, depth: 0 });
			if (task !== null) {
				const first = blocks[0];
				if (first === undefined) blocks.push({ text: renderTaskMarker(task.checked).trimEnd(), isList: false });
				else first.text = renderTaskMarker(task.checked) + first.text;
			}
			return renderMarkdownListItem(marker, blocks);
		}).join('\n');
	}

	/**
	 * A table as a native GFM pipe table. Cells render their inline run
	 * with hard breaks collapsed to spaces (pipe cells are single-line),
	 * then pipe-escape — always last, so pipes inside link labels or
	 * destinations cannot break the row.
	 */
	private visitTable(node: ProfileTableNode, path: string): string {
		this.degrade(node.kind, DIAGNOSTIC_CODES.tablePipeApproximation, path);
		const header = node.header.map((cell, index) => this.pipeCell(cell, `${path}/header/${index}`));
		const rows = node.rows.map((row, rowIndex) =>
			row.map((cell, cellIndex) => this.pipeCell(cell, `${path}/rows/${rowIndex}/${cellIndex}`))
		);
		return renderPipeTable(header, rows);
	}

	/** One pipe cell: inline run, single-line, pipes escaped last. */
	private pipeCell(cell: readonly ProfileInlineNode[], path: string): string {
		const inline = this.visitInlineChildren(cell, path);
		const singleLine = inline.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, ' ').trim();
		return escapeTableCellPipes(singleLine);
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

	/** A video as a link to its first source URL (GFM has no media syntax). */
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

	/** A callout as a GFM alert: `> [!KIND]` then the body, quoted. */
	private visitCallout(
		node: Extract<ProfileNode, { kind: 'callout' }>,
		path: string
	): string {
		const body = joinBlocks(
			node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
		);
		const native = ['note', 'tip', 'important', 'warning', 'caution'].includes(node.calloutKind);
		const title = node.title === undefined ? '' : escapeGfmText(collapseWhitespace(node.title));
		const tag = native
			? renderGfmAlertTag(node.calloutKind) + (title === '' ? '' : `\n\n**${title}**`)
			: `**${title || escapeGfmText(node.calloutKind)}**`;
		return this.prefixQuoteLines(body.length > 0 ? `${tag}\n\n${body}` : tag);
	}

	// -- Inline-level visitor ------------------------------------------------

	private visitInline(node: ProfileInlineNode, path: string): string {
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'gfm/internal-link-anchor-html', path);
			return anchor + this.visitInline(node, path);
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'text':
				return escapeGfmText(collapseWhitespace(node.value));
			case 'emphasis':
				return this.wrapInline(node.children, '*', path);
			case 'strong':
				return this.wrapInline(node.children, '**', path);
			case 'delete':
				// Native GFM strikethrough. The inner run is escaped with the
				// GFM policy (all `~` backslash-escaped), so a tilde run in
				// the content can never close the delimiter.
				return this.wrapInline(node.children, '~~', path);
			case 'codeInline':
				return renderCodeSpan(node.value);
			case 'mathInline':
				this.degrade(node.kind, DIAGNOSTIC_CODES.mathInlineHtmlFallback, path);
				return `<span class="math-inline">${escapeHtmlText(node.value)}</span>`;
			case 'subscript':
				// No subscript syntax in the GFM spec: raw inline HTML, the
				// loss is recorded.
				this.degrade(node.kind, DIAGNOSTIC_CODES.subscriptHtmlFallback, path);
				return `<sub>${this.visitInlineChildren(node.children, path)}</sub>`;
			case 'superscript':
				// No superscript syntax in the GFM spec: raw inline HTML.
				this.degrade(node.kind, DIAGNOSTIC_CODES.superscriptHtmlFallback, path);
				return `<sup>${this.visitInlineChildren(node.children, path)}</sup>`;
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return `![${escapeGfmText(normalizeAttributeNewlines(node.alt ?? ''))}](${formatLinkDestination(
					node.src
				)}${formatLinkTitle(node.title ?? null)})`;
			case 'break':
				return '  \n';
			case 'footnoteRef':
				this.degrade(node.kind, DIAGNOSTIC_CODES.footnoteRefPlainText, path);
				return `[${escapeGfmText(this.footnoteLabels.get(node.reference) ?? node.reference)}]`;
			case 'unknownInline':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownInline, path);
				return this.visitLooseInlineChildren(node, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	private visitInlineChildren(children: readonly ProfileInlineNode[], path: string): string {
		return joinInlineParts(children.map((child, index) => ({
			value: this.visitInline(child, `${path}/children/${index}`),
			hardBreak: child.kind === 'break'
		})));
	}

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

	/**
	 * A link as a GFM autolink when the visible label equals the href
	 * (angle-bracket form, `./strategy`); any other link keeps the inline
	 * `[label](dest)` form.
	 */
	private renderLink(node: ProfileLinkNode, path: string): string {
		return preserveInlineBoundaryWhitespace(this.visitInlineChildren(node.children, path), content => {
			const label = trimInline(content);
			const autolink = formatGfmAutolink(node.href, label);
			if (autolink !== null) return autolink;
			const destination = formatLinkDestination(node.href);
			const title = formatLinkTitle(node.title ?? null);
			return `[${label}](${destination}${title})`;
		});
	}

	// -- Degradation-node loose children --------------------------------------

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

	private prefixQuoteLines(block: string): string {
		if (block.length === 0) return '';
		return block
			.split('\n')
			.map(line => (line.length > 0 ? `> ${line}` : '>'))
			.join('\n');
	}
}

/**
 * Type-level membership test for the inline closed set (same dispatch role
 * as the CommonMark renderer's helper).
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
