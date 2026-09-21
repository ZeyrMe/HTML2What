/**
 * RFC-5102 Stories A+B — the Profile-based legacy markdown renderer.
 *
 * A DOM-free, read-only visitor over a `ValidatedDocumentProfile` that
 * renders the legacy markdown flavor (RFC-5101 `ProfileExporter` outcome).
 * Story A covers the foundation: text/paragraph/heading, the inline basics
 * (emphasis, strong, delete, inline code, hard break), the explicit
 * whitespace/escaping/block-separation policy (see `./text-policy`), and
 * the defined `unknownBlock`/`unknownInline` fallback. Story B adds the
 * structure/resource mappings: lists (nested, tab-indented), blockquotes,
 * ragged pipe-escaped tables, figures, links, images and code blocks.
 * Math, footnotes and callouts keep their Story A plain-text degradation
 * until Story C.
 *
 * Every `ProfileNodeKind` is handled by an exhaustive switch whose default
 * branch is gated on a local `assertNeverRenderer` (the `profile/nodes`
 * exhaustiveness helper cannot be imported here: the module-boundary gate
 * allows `profile/*` type-only). Adding a Profile kind without handling it
 * is therefore a compile error, and a value that still slips through at
 * runtime fails loudly instead of being silently mishandled.
 *
 * Kinds whose full mapping still belongs to Story C (math, footnotes,
 * callouts) get a best-effort rendering here — content is never silently
 * dropped — but every such node is explicitly recorded as a degradation
 * (`plain-text` strategy) plus a diagnostic, so the lossy outcome stays
 * queryable per kind until Story C lands and removes the degradation.
 * Story B mapped list/blockquote/table/figure/link/image/code natively,
 * mirroring the legacy DOM renderer (`src/markdown.ts`) so the Story C
 * dual-run can compare byte-for-byte.
 *
 * Module constraints (RFC-2301 / RFC-5102 boundary):
 * - DOM-free: no DOM imports, no host globals; `profile/*` references are
 *   type-only, the only runtime imports are sibling modules inside
 *   `exporters/`. No parser, source, rules or registry access.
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
} from '../../../profile/nodes';
import type { ValidatedDocumentProfile } from '../../contracts';
import type {
	ExportCapabilityEntry,
	ExportDegradation,
	ExportDiagnostic
} from '../../contracts';
import { formatLegacyLinkDestination, formatLegacyLinkTitle } from '../render/markdown-format';
import {
	collapseWhitespace,
	escapeLegacyTableCell,
	escapeLegacyText,
	joinBlocks,
	normalizeInline,
	renderCodeSpan
} from './text-policy';

/**
 * Closed set of stable diagnostic codes this renderer emits (RFC-3301
 * catalog membership for exporter-domain codes is pending; these codes are
 * the renderer's declared stable strings until then).
 */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A kind whose full mapping still lands in Story C took its declared fallback. */
	unsupportedKind: 'legacy-md/unsupported-kind',
	/** An `unknownBlock` degradation node was rendered via its children. */
	unknownBlock: 'legacy-md/unknown-block-fallback',
	/** An `unknownInline` degradation node was rendered via its children. */
	unknownInline: 'legacy-md/unknown-inline-fallback'
} as const);

/** Aggregate result of one render call; consumed by the exporter wrapper. */
export interface ProfileMarkdownRenderResult {
	readonly output: string;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: readonly ExportCapabilityEntry[];
	readonly degradations: readonly ExportDegradation[];
}

/**
 * Exhaustiveness gate for the renderer's kind switches. In a switch that
 * covers every kind union member the `default` branch sees `never`, so this
 * call type-checks; an unhandled new kind is a compile error and an
 * unvalidated runtime value fails loudly. Mirrors `assertNeverProfileNode`,
 * which cannot be runtime-imported across the exporter boundary.
 */
function assertNeverRenderer(value: never): never {
	throw new Error(
		`Unhandled ProfileNode value reached the legacy markdown renderer: ${JSON.stringify(value)}`
	);
}

/**
 * Render the content tree of a validated profile into the legacy markdown
 * flavor. Read-only with respect to the profile; returns the output plus
 * queryable diagnostics, per-kind capabilities and degradations.
 */
export function renderProfileMarkdown(
	profile: ValidatedDocumentProfile
): ProfileMarkdownRenderResult {
	const renderer = new LegacyProfileMarkdownRenderer();
	const output = renderer.renderRoot(profile.content);
	return renderer.finish(output);
}

/** Per-call renderer state: output assembly plus queryable bookkeeping. */
class LegacyProfileMarkdownRenderer {
	private readonly diagnostics: ExportDiagnostic[] = [];
	private readonly kindCounts = new Map<ProfileNodeKind, number>();
	private readonly degradationCounts = new Map<ProfileNodeKind, number>();

	/** Render the root `content` node (`document` kind expected). */
	/** Reset per-call state before the traversal starts. */
	renderRoot(content: ProfileNode): string {
		this.listDepth = 0;
		return this.visitBlock(content, '/content');
	}

	/** Freeze the per-call accumulators into the aggregate result. */
	finish(output: string): ProfileMarkdownRenderResult {
		const capabilities: ExportCapabilityEntry[] = [];
		for (const kind of [...this.kindCounts.keys()].sort()) {
			const count = this.kindCounts.get(kind);
			if (count !== undefined) {
				capabilities.push({
					kind,
					level: this.degradationCounts.has(kind) ? 'approximate' : 'exact',
					count
				});
			}
		}
		const degradations: ExportDegradation[] = [];
		for (const kind of [...this.degradationCounts.keys()].sort()) {
			const count = this.degradationCounts.get(kind);
			if (count !== undefined) {
				degradations.push({ kind, strategy: 'plain-text', count });
			}
		}
		return Object.freeze({
			output,
			diagnostics: Object.freeze(
				this.diagnostics.map(diagnostic => Object.freeze({ ...diagnostic }))
			),
			capabilities: Object.freeze(capabilities.map(entry => Object.freeze({ ...entry }))),
			degradations: Object.freeze(
				degradations.map(entry => Object.freeze({ ...entry }))
			)
		});
	}

	/** Count a visited node; every visited kind appears in the summary. */
	private count(kind: ProfileNodeKind): void {
		this.kindCounts.set(kind, (this.kindCounts.get(kind) ?? 0) + 1);
	}

	/**
	 * Record an explicit degradation for a kind that took a defined
	 * fallback, plus a per-node diagnostic. Never silent: content that
	 * cannot be rendered exactly is reported here.
	 */
	private degrade(kind: ProfileNodeKind, code: string, path: string): void {
		this.degradationCounts.set(kind, (this.degradationCounts.get(kind) ?? 0) + 1);
		this.diagnostics.push({ code, path });
	}

	// -- Block-level visitor -------------------------------------------------

	/**
	 * Render one node in a block slot (the widest union: the root `content`
	 * node and the loose children of degradation nodes). Inline nodes in a
	 * block slot are rendered inline so no text is dropped.
	 */
	private visitBlock(node: ProfileNode, path: string): string {
		if (isInlineNode(node)) {
			return normalizeInline(this.visitInline(node, path));
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'document':
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'paragraph':
				return normalizeInline(this.visitInlineChildren(node.children, path));
			case 'heading':
				return `${'#'.repeat(node.level)} ${normalizeInline(
					this.visitInlineChildren(node.children, path)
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
				// Only reachable in a block slot outside a list (a shape the
				// RFC-3103 validator rejects); render children so nothing is dropped.
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'codeBlock': {
				const language = node.language ?? '';
				return `\`\`\`${language}\n${node.value}\n\`\`\``;
			}
			case 'mathBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return `$$\n${node.value}\n$$`;
			case 'table':
				return this.visitTable(node, path);
			case 'figure': {
				const blocks = node.children.map((child, index) =>
					this.visitBlock(child, `${path}/children/${index}`)
				);
				const caption =
					node.caption === undefined
						? ''
						: normalizeInline(this.visitInlineChildren(node.caption, `${path}/caption`));
				return joinBlocks([...blocks, caption]);
			}
			case 'callout': {
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				const body = joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
				return this.prefixQuoteLines(`[!${node.calloutKind}]\n${body}`);
			}
			case 'unknownBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownBlock, path);
				return this.visitLooseChildren(node.children, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/**
	 * Render a list in the legacy flavor (Story B). Mirrors the legacy DOM
	 * renderer's `list`/`listItem` rules: `- ` bullets / `N. ` numbers, one
	 * line per item (blank lines inside an item are dropped), every
	 * continuation line indented by one tab, and nested-list markers
	 * prefixed with one tab per nesting level — so a nested item under a
	 * top-level bullet renders at two tabs, exactly like the legacy output
	 * (the nested list's own tab plus the enclosing item's continuation
	 * tab). `listDepth` is per-render-call state (reset every render) and
	 * never escapes the renderer instance's single-threaded traversal.
	 */
	private listDepth = 0;

	private visitList(node: ProfileListNode, path: string): string {
		const previousDepth = this.listDepth;
		const depth = previousDepth + 1;
		this.listDepth = depth;
		try {
			const items = node.items.map((item, index) => {
				this.count(item.kind);
				const itemLines: string[] = [];
				for (const [childIndex, child] of item.children.entries()) {
					const block = this.visitBlock(child, `${path}/items/${index}/children/${childIndex}`);
					for (const line of block.split('\n')) {
						if (line.length > 0) itemLines.push(line);
					}
				}
				// Continuation lines (nested lists, further paragraphs) get one
				// tab, matching the legacy `listItem` rule's `join('\n\t')`.
				const body = itemLines.join('\n\t');
				const marker = `${'\t'.repeat(Math.max(0, depth - 1))}${
					node.ordered ? `${index + 1}. ` : '- '
				}`;
				return `${marker}${body}`;
			});
			return items.filter(item => item.length > 0).join('\n');
		} finally {
			this.listDepth = previousDepth;
		}
	}

	private visitTable(node: ProfileTableNode, path: string): string {
		const header = node.header.map((cell, index) =>
			this.renderTableCell(cell, `${path}/header/${index}`)
		);
		const rows = node.rows.map((row, rowIndex) =>
			row.map((cell, cellIndex) =>
				this.renderTableCell(cell, `${path}/rows/${rowIndex}/${cellIndex}`)
			)
		);
		// Legacy ragged-table policy (`src/markdown.ts`): a markdown table's
		// width is fixed by its separator row, and source tables can be ragged,
		// so every row (header included) is sized to the widest row — trailing
		// columns are preserved and short rows are padded with empty cells.
		const width = Math.max(header.length, ...rows.map(row => row.length));
		const line = (cells: readonly string[]): string =>
			`| ${Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ')} |`;
		const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
		return [line(header), separator, ...rows.map(line)].join('\n');
	}

	/** One table cell: inline run rendered, then flattened to the legacy
	 * single-line, pipe-escaped cell policy. */
	private renderTableCell(cell: readonly ProfileInlineNode[], path: string): string {
		return escapeLegacyTableCell(normalizeInline(this.visitInlineChildren(cell, path)));
	}

	// -- Inline-level visitor ------------------------------------------------

	/** Render one node in an inline slot (the inline closed set). */
	private visitInline(node: ProfileInlineNode, path: string): string {
		this.count(node.kind);
		switch (node.kind) {
			case 'text':
				return escapeLegacyText(collapseWhitespace(node.value));
			case 'emphasis':
				return this.wrapInline(node.children, '*', path);
			case 'strong':
				return this.wrapInline(node.children, '**', path);
			case 'delete':
				return this.wrapInline(node.children, '~~', path);
			case 'codeInline':
				return renderCodeSpan(node.value);
			case 'mathInline':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return `$${node.value}$`;
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return `![${node.alt ?? ''}](${formatLegacyLinkDestination(node.src)}${this.renderImageTitle(
					node.title
				)})`;
			case 'break':
				return '\n';
			case 'footnoteRef':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unsupportedKind, path);
				return `[^${node.reference}]`;
			case 'unknownInline':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownInline, path);
				return this.visitLooseInlineChildren(node, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/** Render inline children in order. */
	private visitInlineChildren(
		children: readonly ProfileInlineNode[],
		path: string
	): string {
		return children
			.map((child, index) => this.visitInline(child, `${path}/children/${index}`))
			.join('');
	}

	/** Wrap normalized inline children in a paired delimiter. */
	private wrapInline(
		children: readonly ProfileInlineNode[],
		delimiter: string,
		path: string
	): string {
		const inner = normalizeInline(this.visitInlineChildren(children, path));
		return inner.length > 0 ? `${delimiter}${inner}${delimiter}` : '';
	}

	private renderLink(node: ProfileLinkNode, path: string): string {
		const label = normalizeInline(this.visitInlineChildren(node.children, path));
		const destination = formatLegacyLinkDestination(node.href);
		const title = formatLegacyLinkTitle(node.title ?? null);
		return `[${label}](${destination}${title})`;
	}

	/**
	 * Image titles follow the legacy `image` rule (not the link-title
	 * policy): the title is emitted raw after a space inside the parens,
	 * `![alt](src "title")`, with no escaping — the resource's `src`, `alt`
	 * and `title` are the Profile's semantic resource fields.
	 */
	private renderImageTitle(title: string | undefined): string {
		return title === undefined || title.length === 0 ? '' : ` "${title}"`;
	}

	// -- Degradation-node loose children --------------------------------------

	/**
	 * Render the loose child union of a degradation node in a block slot:
	 * block children keep block separation, inline children are assembled
	 * into one paragraph. Nothing is dropped — the subtree was already
	 * preserved upstream by the normalizer's defined degradation.
	 */
	private visitLooseChildren(children: readonly ProfileNode[], path: string): string {
		const blocks: string[] = [];
		let inlineRun = '';
		const flushInline = (): void => {
			const inline = normalizeInline(inlineRun);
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
	 * run: inline children join the run, block children (legal in the widest
	 * unknown union) are spliced in with block separation so no nested
	 * content is dropped.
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
