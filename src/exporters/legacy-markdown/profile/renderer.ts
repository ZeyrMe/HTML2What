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
 * Story C maps the remaining special semantics natively: display/inline
 * math (`$$`/`$`), footnote references plus a definitions/index mapping
 * built from the profile's optional `footnotes` collection, and callouts
 * as quoted GFM alert blocks — none of these degrade to plain text anymore.
 *
 * Every `ProfileNodeKind` is handled by an exhaustive switch whose default
 * branch is gated on a local `assertNeverRenderer` (the `profile/nodes`
 * exhaustiveness helper cannot be imported here: the module-boundary gate
 * allows `profile/*` type-only). Adding a Profile kind without handling it
 * is therefore a compile error, and a value that still slips through at
 * runtime fails loudly instead of being silently mishandled.
 *
 * Kinds whose full mapping landed in Story C (math, footnotes, callouts)
 * render their formal legacy markdown semantics — `$$…$$`/`$…$`, `[^label]`
 * refs with an appended `[^label]: content` definitions section, and
 * `> [!kind]` quoted callouts — and are reported as `exact` capabilities
 * with no degradation. Only a `listItem` outside a list (a shape the
 * RFC-3103 validator rejects) keeps an explicit `plain-text` degradation,
 * plus the `unknownBlock`/`unknownInline` structural fallbacks.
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
import type { DocumentProfile } from '../../../profile/document';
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
	/** A `listItem` reached a block slot outside a list (validator-rejected shape). */
	unsupportedKind: 'legacy-md/unsupported-kind',
	/** An `unknownBlock` degradation node was rendered via its children. */
	unknownBlock: 'legacy-md/unknown-block-fallback',
	/** An `unknownInline` degradation node was rendered via its children. */
	unknownInline: 'legacy-md/unknown-inline-fallback',
	/**
	 * A `footnoteRef` label resolved to no definition in the profile's
	 * `footnotes` collection (including the collection being absent).
	 * The `[^label]` reference is still emitted — nothing is silently
	 * dropped — but the dangling reference stays queryable here.
	 */
	footnoteRefWithoutDefinition: 'legacy-md/footnote-ref-without-definition'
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
 * One footnote definition as exposed by the profile's optional `footnotes`
 * collection (RFC-3102 shape, carried on `profile/document`'s
 * `DocumentProfile`). Typed through the allowlisted profile data model —
 * never imported from `profile/references` across the exporter boundary.
 */
type ProfileFootnoteDefinition = NonNullable<DocumentProfile['footnotes']>[number];

/**
 * Render the content tree of a validated profile into the legacy markdown
 * flavor. Read-only with respect to the profile; returns the output plus
 * queryable diagnostics, per-kind capabilities and degradations.
 */
export function renderProfileMarkdown(
	profile: ValidatedDocumentProfile
): ProfileMarkdownRenderResult {
	const renderer = new LegacyProfileMarkdownRenderer();
	const output = renderer.renderRoot(profile.content, profile.footnotes);
	return renderer.finish(output);
}

/** Per-call renderer state: output assembly plus queryable bookkeeping. */
class LegacyProfileMarkdownRenderer {
	private readonly diagnostics: ExportDiagnostic[] = [];
	private readonly kindCounts = new Map<ProfileNodeKind, number>();
	private readonly degradationCounts = new Map<ProfileNodeKind, number>();
	/** Story C: definitions indexed by id (the validator's matching key),
	 * with the human-readable label as a secondary alias. */
	private readonly footnoteIndex = new Map<string, ProfileFootnoteDefinition>();
	private preserveTableCellWhitespace = false;

	/**
	 * Render the root `content` node (`document` kind expected), then the
	 * footnote definitions section built from the profile's optional
	 * `footnotes` collection. Per-call state (including the footnote
	 * index) is reset before the traversal starts.
	 */
	renderRoot(
		content: ProfileNode,
		footnotes: readonly ProfileFootnoteDefinition[] | undefined
	): string {
		this.listDepth = 0;
		this.footnoteIndex.clear();
		if (footnotes !== undefined) {
			for (const definition of footnotes) {
				// Primary key is the definition id — the RFC-3103 validator binds
				// `footnoteRef.reference` against ids. The optional label is a
				// secondary alias (first definition wins) so legacy profiles
				// whose references carry marker labels still resolve.
				if (!this.footnoteIndex.has(definition.id)) {
					this.footnoteIndex.set(definition.id, definition);
				}
				const label = definition.label;
				if (label !== undefined && !this.footnoteIndex.has(label)) {
					this.footnoteIndex.set(label, definition);
				}
			}
		}
		const body = this.visitBlock(content, '/content');
		return this.appendFootnoteDefinitions(body, footnotes);
	}

	/**
	 * Story C footnote definitions section. Definitions available on the
	 * profile are emitted in profile order as legacy `[^key]: content`
	 * blocks (key = label when present, else the definition id;
	 * continuation lines are preserved verbatim from the rendered). References were resolved
	 * inline during traversal; a reference that resolved to no definition
	 * kept its `[^reference]` output and recorded a stable diagnostic —
	 * never a silent loss.
	 */
	private appendFootnoteDefinitions(
		body: string,
		footnotes: readonly ProfileFootnoteDefinition[] | undefined
	): string {
		if (footnotes === undefined || footnotes.length === 0) {
			return body;
		}
		const blocks = footnotes.map((definition, position) => {
			const rendered = this.visitLooseChildren(
				definition.content,
				`/footnotes/${position}/content`
			);
			const lines = rendered.split('\n');
			const first = lines[0] ?? '';
			const rest = lines.slice(1);
			return [`[^${definitionLabel(definition)}]: ${first}`, ...rest].join('\n');
		});
		return joinBlocks([body, ...blocks]);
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
				// Story C: display math is a native legacy-flavor construct.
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
				// Story C: native callout/alert blockquote — kind line, optional
				// fold marker (`-`/`+`) and optional verbatim title, then the
				// quoted body. Nodes without a title render bare `> [!kind]`
				// (no fabricated title); the adapter defaults the DOM-facing
				// path to the capitalized kind, matching the legacy renderer.
				const body = joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
				const fold = node.fold === undefined ? '' : node.fold;
				const title = node.title === undefined ? '' : ` ${node.title}`;
				return this.prefixQuoteLines(`[!${node.calloutKind}]${fold}${title}\n${body}`);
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
	 * continuation line indented by one tab. Each item carries the legacy
	 * `listItem` depth prefix (`level - 1` tabs); the legacy `list` rule's
	 * `content.trim()` strips the leading tabs of the first item only, so
	 * non-first items keep an extra depth level of indentation relative to
	 * the first item. Nested indentation is supplied by each enclosing list
	 * item's continuation join.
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
				const marker = `${node.ordered ? `${index + 1}. ` : '- '}`;
				// Legacy `listItem` depth prefix (`level - 1` tabs). Kept for every
				// item; the first item's is stripped by the list-level trim below.
				const prefix = '\t'.repeat(depth - 1);
				return `${prefix}${marker}${body}`;
			});
			const joined = items.filter(item => item.length > 0).join('\n');
			// Legacy `list` rule `content.trim()`: strips the leading whitespace of
			// the first line, i.e. the first item's depth prefix.
			return joined.replace(/^[ \t]*/, '');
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
		// Legacy header policy: the canonicalizer only fills `header` from a
		// `<thead>` group or an all-`<th>` first row; when it is empty the
		// legacy renderer (`src/markdown.ts`) promoted the first body row to
		// the header line and never emitted an empty header row before the
		// separator.
		const headerIsEmpty = header.length === 0 && rows.length > 0;
		const headerLine = headerIsEmpty ? (rows[0] ?? []) : header;
		const bodyRows = headerIsEmpty ? rows.slice(1) : rows;
		// Legacy ragged-table policy (`src/markdown.ts`): a markdown table's
		// width is fixed by its separator row, and source tables can be ragged,
		// so every row (header included) is sized to the widest row — trailing
		// columns are preserved and short rows are padded with empty cells.
		const width = Math.max(headerLine.length, ...bodyRows.map(row => row.length));
		const line = (cells: readonly string[]): string =>
			`| ${Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ')} |`;
		const separator = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
		return [line(headerLine), separator, ...bodyRows.map(line)].join('\n');
	}

	/** One table cell: inline run rendered, then flattened to the legacy
	 * single-line, pipe-escaped cell policy. */
	private renderTableCell(cell: readonly ProfileInlineNode[], path: string): string {
		const previous = this.preserveTableCellWhitespace;
		this.preserveTableCellWhitespace = true;
		try {
			return escapeLegacyTableCell(this.visitInlineChildren(cell, path));
		} finally {
			this.preserveTableCellWhitespace = previous;
		}
	}

	// -- Inline-level visitor ------------------------------------------------

	/** Render one node in an inline slot (the inline closed set). */
	private visitInline(node: ProfileInlineNode, path: string): string {
		this.count(node.kind);
		switch (node.kind) {
			case 'text':
				return escapeLegacyText(
					this.preserveTableCellWhitespace ? node.value : collapseWhitespace(node.value)
				);
			case 'emphasis':
				return this.wrapInline(node.children, '*', path);
			case 'strong':
				return this.wrapInline(node.children, '**', path);
			case 'delete':
				return this.wrapInline(node.children, '~~', path);
			case 'codeInline':
				return renderCodeSpan(node.value);
			case 'mathInline':
				// Story C: inline math is a native legacy-flavor construct.
				return `$${node.value}$`;
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return `![${node.alt ?? ''}](${formatLegacyLinkDestination(node.src)}${this.renderImageTitle(
					node.title
				)})`;
			case 'break':
				return this.preserveTableCellWhitespace ? '  \n' : '\n';
			case 'footnoteRef': {
				// Story C: stable reference output resolved against the profile's
				// definitions index; when no definition is available the raw
				// reference is still emitted plus a stable diagnostic — never a
				// silent loss.
				const definition = this.footnoteIndex.get(node.reference);
				if (definition === undefined) {
					this.diagnostics.push({
						code: DIAGNOSTIC_CODES.footnoteRefWithoutDefinition,
						path
					});
					return `[^${node.reference}]`;
				}
				return `[^${definitionLabel(definition)}]`;
			}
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
			.map(line => (line.length > 0 ? `> ${line}` : '> '))
			.join('\n');
	}
}

/**
 * Stable output label of one footnote definition: the human-readable label
 * (marker text) when present, else the engine-minted definition id — the
 * same key the appended `[^key]: content` definition line uses, so a
 * reference and its definition always name the same marker. Pure and
 * total.
 */
function definitionLabel(definition: ProfileFootnoteDefinition): string {
	return definition.label ?? definition.id;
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
