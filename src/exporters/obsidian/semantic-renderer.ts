import { isSimpleTable } from '../tables';
import { renderPipeTable } from '../gfm/strategy';
import { serializeHtmlFragment } from '../html/serializer';
import { collectLinkTargets, takeMarkdownAnchor } from '../anchors';
/**
 * RFC-5203 Story A — the Obsidian semantic renderer.
 *
 * A DOM-free, read-only visitor over a `ValidatedDocumentProfile` that maps
 * the three Obsidian-specific semantics onto native Obsidian markdown:
 *
 * - **Callout** — the Profile `calloutKind` field maps onto the Obsidian
 *   callout type via the closed Obsidian vocabulary table
 *   (`OBSIDIAN_CALLOUT_KINDS`): every member of the Profile closed set
 *   (`note`/`tip`/`important`/`warning`/`caution`) and every documented
 *   Obsidian type/alias round-trips verbatim (`> [!faq]` stays `> [!faq]`,
 *   per the RFC-4405 evidence contract). A value outside the table degrades
 *   to the stable `note` fallback plus a queryable diagnostic — never
 *   silently, never as a free-form pass-through. Callout children (including
 *   nested callouts) are rendered inside the blockquote; each line, including
 *   blank separator lines, carries the `>` prefix so nesting composes.
 *   The Profile callout node's optional `title`/`fold` fields
 *   are emitted in Obsidian's `[!type]fold title` header form; the type
 *   mapping itself is the pure closed-set function `mapObsidianCalloutKind`
 *   and stays the single mapping point.
 * - **Math** — `mathBlock` renders as Obsidian display math
 *   (`$$` fence on its own lines), `mathInline` as `$…$`; both carry the
 *   serialized TeX source verbatim. The RFC-5201 matrix separately declares
 *   the re-render loss as `approximate` for the Obsidian format.
 * - **Footnote** — `footnoteRef` resolves against the profile's optional
 *   `footnotes` collection (definition `id` primary, `label` secondary
 *   alias, first definition wins — the same binding key the RFC-3103
 *   validator uses). Every reference renders as `[^label]`, a reference with
 *   no definition keeps its raw `[^reference]` output plus a stable
 *   diagnostic, and the definitions section is appended in profile order as
 *   `[^label]: content` blocks (continuation lines indented four spaces).
 *   Repeated references to one definition all name the same label and the
 *   definition is emitted once.
 *
 * The surrounding structure (text/heading/paragraph/inline basics, lists,
 * blockquotes, tables, code, figures, links, images, thematic breaks,
 * unknown fallbacks) mirrors the shipped legacy renderer so no dialect
 * decision beyond the three semantics is introduced here. Links stay
 * standard markdown (`[label](dest "title")`); wiki-link conversion and
 * attachment path rewriting are explicit Story B options, and frontmatter,
 * diagnostics completion and registry wiring are Story C.
 *
 * The renderer reads Profile fields only — it never inspects source
 * classes, ids, site rules or DOM evidence; all page-matching semantics were
 * already collapsed upstream into the closed Profile algebra.
 *
 * Every `ProfileNodeKind` is handled by an exhaustive switch gated on a
 * local `assertNeverRenderer`, so a new Profile kind is a compile error and
 * an unvalidated runtime value fails loudly.
 *
 * Module constraints (RFC-2301 / RFC-5102 boundary, same as the legacy
 * renderer):
 * - DOM-free: no DOM imports, no host globals; `profile/*` references are
 *   type-only, the only runtime imports are sibling modules inside
 *   `exporters/`. No parser, source, rules or registry access.
 * - Read-only: the profile tree is only ever read, never mutated.
 * - No module-level mutable state: the frozen tables are const data; all
 *   accumulators live on a per-call renderer instance, so concurrent render
 *   calls cannot interfere.
 */

import type {
	ProfileCalloutKind,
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
import type { DocumentProfile } from '../../profile/document';
import { renderFencedCodeBlock, renderMarkdownListItem, listItemPrefix, preserveInlineBoundaryWhitespace, joinInlineParts, normalizeAttributeNewlines, formatLinkTitle } from '../commonmark/primitives';
import {
	formatLegacyLinkDestination
} from '../markdown-shared/markdown-format';
import {
	collapseWhitespace,
	escapeLegacyTableCell,
	escapeLegacyText,
	joinBlocks,
	trimInline,
	renderCodeSpan
} from '../markdown-shared/text-policy';

/**
 * `true` exactly when `Mirror` and `Closed` are the identical union (same
 * compile-time identity technique as `exporters/contracts`).
 */
type ClosedSetIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;

// ---------------------------------------------------------------------------
// Closed Obsidian callout vocabulary (the dialect closed set)
// ---------------------------------------------------------------------------

/**
 * The closed set of callout types the Obsidian dialect emits.
 *
 * The union of the Profile closed set (`note`, `tip`, `important`,
 * `warning`, `caution` — pinned to `ProfileCalloutKind` below) and the
 * documented Obsidian vocabulary with its aliases, mirroring the RFC-4405
 * family evidence table: Obsidian renders every entry natively (aliases
 * included), so a kind in this table round-trips verbatim — `> [!faq]`
 * stays `> [!faq]`. Anything outside the table is an unknown type and
 * takes the stable `note` fallback.
 */
export const OBSIDIAN_CALLOUT_KINDS = Object.freeze([
	'note',
	'abstract',
	'summary',
	'tldr',
	'info',
	'todo',
	'tip',
	'hint',
	'important',
	'success',
	'check',
	'done',
	'question',
	'help',
	'faq',
	'warning',
	'caution',
	'attention',
	'failure',
	'fail',
	'missing',
	'danger',
	'error',
	'bug',
	'example',
	'quote',
	'cite'
] as const);

/** Fast membership set derived from {@link OBSIDIAN_CALLOUT_KINDS} (frozen). */
const OBSIDIAN_CALLOUT_KIND_SET: ReadonlySet<string> = new Set(OBSIDIAN_CALLOUT_KINDS);

/** Runtime guard for the closed Obsidian callout type set (fail-closed). */
export function isObsidianCalloutKind(kind: string): boolean {
	return OBSIDIAN_CALLOUT_KIND_SET.has(kind);
}

/** Mirror of the Profile `ProfileCalloutKind` closed set. */
const PROFILE_CALLOUT_KINDS = Object.freeze([
	'note',
	'abstract',
	'summary',
	'tldr',
	'info',
	'todo',
	'tip',
	'hint',
	'important',
	'success',
	'check',
	'done',
	'question',
	'help',
	'faq',
	'warning',
	'caution',
	'attention',
	'failure',
	'fail',
	'missing',
	'danger',
	'error',
	'bug',
	'example',
	'quote',
	'cite'
] as const);

/** Fails to compile unless the mirror matches `ProfileCalloutKind` exactly. */
const PROFILE_CALLOUT_KINDS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof PROFILE_CALLOUT_KINDS)[number],
	ProfileCalloutKind
> = true;
void PROFILE_CALLOUT_KINDS_MATCH_CLOSED_SET;

/** Fails to compile unless every Profile callout kind is an Obsidian kind. */
type ProfileKindCoversObsidian<K extends ProfileCalloutKind> = K extends (typeof OBSIDIAN_CALLOUT_KINDS)[number] ? true : never;
const PROFILE_CALLOUT_KINDS_COVERED_BY_OBSIDIAN: ProfileKindCoversObsidian<ProfileCalloutKind> = true;
void PROFILE_CALLOUT_KINDS_COVERED_BY_OBSIDIAN;

/** Result of mapping one Profile callout kind onto the Obsidian dialect. */
export interface ObsidianCalloutKindMapping {
	/** The Obsidian callout type to emit (lowercase, verbatim from the table). */
	readonly kind: string;
	/** `true` when the input was outside the table and degraded to `note`. */
	readonly degraded: boolean;
}

/**
 * Pure closed-set mapping of one Profile `calloutKind` value onto an
 * Obsidian callout type. A table member maps verbatim; any other value
 * (unknown type, non-string) degrades to the stable `note` fallback with
 * `degraded: true`. Total and side-effect free: it never throws and returns
 * a fresh frozen object, so callers can share the result freely.
 */
export function mapObsidianCalloutKind(kind: unknown): ObsidianCalloutKindMapping {
	if (typeof kind === 'string' && isObsidianCalloutKind(kind)) {
		return Object.freeze({ kind, degraded: false });
	}
	return Object.freeze({ kind: 'note', degraded: true });
}

/**
 * Closed set of stable diagnostic codes this renderer emits (RFC-3301
 * catalog membership for exporter-domain codes is pending; these codes are
 * the renderer's declared stable strings until then).
 */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A callout kind outside the Obsidian table degraded to the `note` fallback. */
	unknownCalloutKind: 'obsidian-md/unknown-callout-kind',
	/**
	 * A `footnoteRef` label resolved to no definition in the profile's
	 * `footnotes` collection (including the collection being absent).
	 * The `[^label]` reference is still emitted — nothing is silently
	 * dropped — but the dangling reference stays queryable here.
	 */
	footnoteRefWithoutDefinition: 'obsidian-md/footnote-ref-without-definition',
	/** An `unknownBlock` degradation node was rendered via its children. */
	unknownBlock: 'obsidian-md/unknown-block-fallback',
	/** An `unknownInline` degradation node was rendered via its children. */
	unknownInline: 'obsidian-md/unknown-inline-fallback',
	/** A `listItem` reached a block slot outside a list (validator-rejected shape). */
	unsupportedKind: 'obsidian-md/unsupported-kind',
	/** A video degraded to a reachable source link. */
	mediaLinkFallback: 'obsidian-md/media-link-fallback',
	/** A source that cannot safely be delimited as math is preserved as code. */
	mathSourceFallback: 'obsidian-md/math-source-fallback'
} as const);

/** Raw HTML and unescaped dollars cannot safely occupy a math delimiter. */
function needsLiteralMathFallback(value: string): boolean {
	return /<\/?[a-z][^>]*>|<!|<\?/i.test(value) || /(?:^|[^\\])(?:\\\\)*\$/.test(value);
}

/** Aggregate result of one render call; consumed by the Story C exporter. */
export interface ObsidianSemanticRenderResult {
	readonly output: string;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: readonly ExportCapabilityEntry[];
	readonly degradations: readonly ExportDegradation[];
}

/**
 * RFC-5203 Story C local contract extension: the outcome of one injected
 * wiki-link conversion attempt. A non-empty `markdown` replaces the whole
 * standard link; an empty `markdown` keeps the standard link; either way
 * the diagnostics are surfaced (never dropped).
 */
export interface ObsidianLinkConversionOutcome {
	/** Replacement markdown (e.g. `[[Note|alias]]`), or `''` to keep the standard link. */
	readonly markdown: string;
	readonly diagnostics?: readonly ExportDiagnostic[];
}

/**
 * RFC-5203 Story C local contract extension: the outcome of one injected
 * attachment-path rewrite. `path` is the `src` to render (the original on
 * any rejection — content is never dropped), diagnostics surfaced as-is.
 */
export interface ObsidianAttachmentPathOutcome {
	/** The image `src` to render; the caller keeps the original on rejection. */
	readonly path: string;
	readonly diagnostics?: readonly ExportDiagnostic[];
}

/**
 * RFC-5203 Story C local contract extension: optional per-call, pure
 * link/attachment policies injected by the Story C exporter (backed by the
 * Story B option functions). Omitted hooks keep Story A behavior exactly;
 * provided hooks are pure callbacks with no DOM, filesystem or vault access.
 */
export interface ObsidianSemanticRenderHooks {
	/** Convert one link before standard rendering; `undefined` keeps the standard link silently. */
	readonly convertLink?: (
		href: string,
		label: string,
		formattedTitle: string
	) => ObsidianLinkConversionOutcome | undefined;
	/** Rewrite one image `src` before standard rendering; `undefined` keeps the original. */
	readonly resolveAttachment?: (src: string) => ObsidianAttachmentPathOutcome | undefined;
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
		`Unhandled ProfileNode value reached the Obsidian semantic renderer: ${JSON.stringify(value)}`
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
 * Render the content tree of a validated profile into the Obsidian markdown
 * flavor. Read-only with respect to the profile; returns the output plus
 * queryable diagnostics, per-kind capabilities and degradations.
 */
export function renderObsidianSemantic(
	profile: ValidatedDocumentProfile,
	hooks?: Readonly<ObsidianSemanticRenderHooks>
): ObsidianSemanticRenderResult {
	const renderer = new ObsidianSemanticRenderer(hooks);
	renderer.setLinkTargets(profile);
	const output = renderer.renderRoot(profile.content, profile.footnotes);
	return renderer.finish(output);
}

/** Per-call renderer state: output assembly plus queryable bookkeeping. */
class ObsidianSemanticRenderer {
	setLinkTargets(profile: ValidatedDocumentProfile): void {
		this.profile = profile;
		for (const id of collectLinkTargets(profile)) this.linkTargets.add(id);
	}
	private profile: ValidatedDocumentProfile | undefined;
	private readonly linkTargets = new Set<string>();
	/** RFC-5203 Story C injected link/attachment policies (read-only). */
	private readonly hooks: Readonly<ObsidianSemanticRenderHooks> | undefined;

	constructor(hooks: Readonly<ObsidianSemanticRenderHooks> | undefined) {
		this.hooks = hooks;
	}
	private readonly diagnostics: ExportDiagnostic[] = [];
	private readonly kindCounts = new Map<ProfileNodeKind, number>();
	private readonly degradationCounts = new Map<ProfileNodeKind, number>();
	/** Definitions indexed by id (the validator's matching key), with the
	 * human-readable label as a secondary alias. */
	private readonly footnoteIndex = new Map<string, ProfileFootnoteDefinition>();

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
		this.footnoteIndex.clear();
		if (footnotes !== undefined) {
			for (const definition of footnotes) {
				// Primary key is the definition id — the RFC-3103 validator binds
				// `footnoteRef.reference` against ids. The optional label is a
				// secondary alias (first definition wins) so profiles whose
				// references carry marker labels still resolve.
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
	 * Footnote definitions section. Definitions available on the profile are
	 * emitted in profile order as `[^key]: content` blocks (key = label when
	 * present, else the definition id; continuation lines indented four
	 * spaces). References were resolved inline during traversal; a reference
	 * that resolved to no definition kept its `[^reference]` output and
	 * recorded a stable diagnostic — never a silent loss.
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
			const rest = lines.slice(1).map(line => (line.length > 0 ? `    ${line}` : ''));
			return [`[^${definitionLabel(definition)}]: ${first}`, ...rest].join('\n');
		});
		return joinBlocks([body, ...blocks]);
	}

	/** Freeze the per-call accumulators into the aggregate result. */
	finish(output: string): ObsidianSemanticRenderResult {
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
				degradations.push({ kind, strategy: kind === 'table' ? 'html-passthrough' : 'plain-text', count });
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
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'obsidian/internal-link-anchor-html', path);
			return anchor + "\n\n" + this.visitBlock(node, path);
		}
		if (isInlineNode(node)) {
			return trimInline(this.visitInline(node, path));
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'document':
				return joinBlocks(
					node.children.map((child, index) => this.visitBlock(child, `${path}/children/${index}`))
				);
			case 'paragraph':
				return trimInline(this.visitInlineChildren(node.children, path));
			case 'heading':
				return `${'#'.repeat(node.level)} ${trimInline(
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
				return renderFencedCodeBlock(node.value, node.language ?? '');
			}
			case 'mathBlock':
				if (needsLiteralMathFallback(node.value)) {
					this.degrade(node.kind, DIAGNOSTIC_CODES.mathSourceFallback, path);
					return renderFencedCodeBlock(node.value, '');
				}
				// Obsidian display math: the TeX source between `$$` fence lines.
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
						: trimInline(this.visitInlineChildren(node.caption, `${path}/caption`));
				return joinBlocks([...blocks, caption]);
			}
			case 'callout': {
				// Obsidian callout: `> [!type]` header line then the quoted body.
				// The type is the pure closed-set mapping of the Profile
				// `calloutKind` field; an unknown type takes the stable `note`
				// fallback plus a diagnostic (the body is always preserved).
				// Nested callouts compose: the inner `> [!…]` lines receive the
				// outer quote prefix and become `> > [!…]`.
				const mapping = mapObsidianCalloutKind(node.calloutKind);
				if (mapping.degraded) {
					this.degrade(node.kind, DIAGNOSTIC_CODES.unknownCalloutKind, path);
				}
				const title = node.title === undefined ? '' : escapeLegacyText(node.title.replace(/\s+/g, ' '));
				const header = `[!${mapping.kind}]${node.fold ?? ''}${title === '' ? '' : ` ${title}`}`;
				const body = joinBlocks(
					node.children.map((child, index) =>
						this.visitBlock(child, `${path}/children/${index}`)
					)
				);
				return this.prefixQuoteLines(body.length > 0 ? `${header}\n${body}` : header);
			}
			case 'media': {
				const first = node.sources[0];
				this.degrade(node.kind, DIAGNOSTIC_CODES.mediaLinkFallback, path);
				return first === undefined ? '[video]' : `[video](${first.src})`;
			}
			case 'unknownBlock':
				this.degrade(node.kind, DIAGNOSTIC_CODES.unknownBlock, path);
				return this.visitLooseChildren(node.children, path);
			default:
				return assertNeverRenderer(node);
		}
	}

	/** Parents indent relative nested lists by their own marker width. */

	private visitList(node: ProfileListNode, path: string): string {
		return node.items.map((item, index) => {
			this.count(item.kind);
			const children = item.children;
			const blocks = children.map((child, childIndex) => ({
				text: this.visitBlock(child, `${path}/items/${index}/children/${childIndex}`),
				isList: child.kind === 'list'
			}));
			if (item.checked !== undefined) {
				const state = '[' + (item.checked ? 'x' : ' ') + '] ';
				if (blocks[0] === undefined) blocks.push({ text: state.trimEnd(), isList: false });
				else blocks[0].text = state + blocks[0].text;
			}
			const marker = listItemPrefix({ ordered: node.ordered, ordinal: (node.start ?? 1) + index, depth: 0 });
			return renderMarkdownListItem(marker, blocks);
		}).join('\n');
	}

	private visitTable(node: ProfileTableNode, path: string): string {
		if (!isSimpleTable(node, this.linkTargets)) { this.degrade(node.kind, 'obsidian/table-html-fallback', path); return this.tableHtml(node, path); }
		const rendered = node.rows.map((row, index) => row.cells.map((cell, cellIndex) => {
			const block = cell.children[0];
			return this.renderTableCell(block?.kind === 'paragraph' ? block.children : [], `${path}/rows/${index}/cells/${cellIndex}`);
		}));
		const first = node.rows[0];
		const hasHeader = first !== undefined && first.cells.length > 0 && first.cells.every(cell => cell.header);
		return renderPipeTable(hasHeader ? rendered[0] ?? [] : [], hasHeader ? rendered.slice(1) : rendered);
	}

	private tableHtml(node: ProfileTableNode, path: string): string {
		if (this.profile === undefined) throw new Error('table rendering requires its document');
		const result = serializeHtmlFragment(this.profile, node, path);
		this.diagnostics.push(...result.diagnostics);
		for (const entry of result.capabilities) if (entry.kind !== 'table') this.kindCounts.set(entry.kind, (this.kindCounts.get(entry.kind) ?? 0) + entry.count);
		for (const entry of result.degradations) this.degradationCounts.set(entry.kind, (this.degradationCounts.get(entry.kind) ?? 0) + entry.count);
		return result.output;
	}

	/** One table cell: inline run rendered, then flattened to the
	 * single-line, pipe-escaped cell policy. */
	private renderTableCell(cell: readonly ProfileInlineNode[], path: string): string {
		return escapeLegacyTableCell(trimInline(this.visitInlineChildren(cell, path)));
	}

	// -- Inline-level visitor ------------------------------------------------

	/** Render one node in an inline slot (the inline closed set). */
	private visitInline(node: ProfileInlineNode, path: string): string {
		const anchor = takeMarkdownAnchor(node, this.linkTargets);
		if (anchor !== '') {
			this.degrade(node.kind, 'obsidian/internal-link-anchor-html', path);
			return anchor + this.visitInline(node, path);
		}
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
			case 'subscript':
				// Native Obsidian subscript: the children between `~` markers.
				return this.wrapInline(node.children, '~', path);
			case 'superscript':
				// Native Obsidian superscript: the children between `^` markers.
				return this.wrapInline(node.children, '^', path);
			case 'codeInline':
				return renderCodeSpan(node.value);
			case 'mathInline':
				if (needsLiteralMathFallback(node.value) || /[\r\n]/.test(node.value)) {
					this.degrade(node.kind, DIAGNOSTIC_CODES.mathSourceFallback, path);
					return renderCodeSpan(node.value);
				}
				// Obsidian inline math: the TeX source between `$` markers.
				return `$${node.value}$`;
			case 'link':
				return this.renderLink(node, path);
			case 'image': {
				// Story C: an injected attachment policy may rewrite the `src`;
				// the caller keeps the original path on rejection, so the image is
				// never dropped and the diagnostics are surfaced.
				const resolution = this.hooks?.resolveAttachment?.(node.src);
				let src = node.src;
				if (resolution !== undefined) {
					src = resolution.path;
					for (const diagnostic of resolution.diagnostics ?? []) {
						this.diagnostics.push({ ...diagnostic });
					}
				}
				// Alt is an inline label slot: `]`/`[`/emphasis markers in the raw
				// value would break the image syntax (`![a]b](src)` loses the
				// image), so it passes through the same inline text policy as text
				// nodes. Attribute newlines remain separate from explicit break nodes.
				const alt = escapeLegacyText(normalizeAttributeNewlines(node.alt ?? ''));
				return `![${alt}](${formatLegacyLinkDestination(src)}${formatLinkTitle(
					node.title ?? null
				)})`;
			}
			case 'break':
				return '  \n';
			case 'footnoteRef': {
				// Stable reference output resolved against the profile's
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
		return preserveInlineBoundaryWhitespace(this.visitInlineChildren(node.children, path), content => {
			const label = trimInline(content);
			const title = formatLinkTitle(node.title ?? null);
			// Story C: an injected wiki-link policy may replace the standard link;
			// an empty replacement keeps the standard link and the diagnostics are
			// surfaced either way (never dropped).
			const conversion = this.hooks?.convertLink?.(node.href, label, title);
			if (conversion !== undefined) {
				for (const diagnostic of conversion.diagnostics ?? []) {
					this.diagnostics.push({ ...diagnostic });
				}
				if (conversion.markdown.length > 0) return conversion.markdown;
			}
			const destination = formatLegacyLinkDestination(node.href);
			return `[${label}](${destination}${title})`;
		});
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
			const inline = trimInline(inlineRun);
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
 * Stable output label of one footnote definition: the human-readable label
 * (marker text) when present, else the engine-minted definition id — the
 * same key the appended `[^key]: content` definition line uses, so a
 * reference and its definition always name the same marker. Pure and total.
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
