/**
 * RFC-3202 Story B — DOM-to-Profile canonicalizer visitor.
 *
 * Story A delivered the block/inline visitor skeleton with text and
 * paragraphs. Story B migrates the structural closed set: headings,
 * blockquotes, nested lists/list items, tables (ragged rows allowed),
 * figures with captions, links and images.
 *
 * Story C adds the stable semantic fields: code blocks (verbatim value +
 * language), inline code, display/inline math (verbatim LaTeX value),
 * footnote references and callouts (closed kind set) — all delivered as
 * explicit semantic roles by the DOM-facing adapter; the canonicalizer
 * itself never reads `class`/`id`/`data-*`.
 *
 * Everything is read exclusively through the {@link DomCanonicalizerAdapter}
 * port; semantic fields (heading level, ordered list, safe href/src/alt/title,
 * table-cell grouping) come only from the port's restricted
 * {@link CanonicalElementSemantics} — never from raw DOM attributes. The
 * canonicalizer never resolves URLs: relative href/src strings are written
 * into the Profile exactly as the adapter provided them.
 *
 * Structural rules:
 * - Every context is explicitly block or inline. Block-producing structures
 *   in inline slots route through the `onUnknownNode` callback first and are
 *   reported as typed issues when unhandled — never silently lifted or lost.
 * - Unknown elements MUST be handled by an explicit `onUnknownNode` callback;
 *   there is no built-in raw-HTML or sanitizer fallback. Missing callbacks,
 *   `undefined` returns and illegal kinds all produce typed issues.
 * - Adjacent text runs merge; whitespace-only text and empty paragraphs are
 *   dropped; HTML whitespace in ordinary text collapses to a single space and
 *   is trimmed at paragraph boundaries (Story A behavior, unchanged).
 * - Tables keep rows exactly as adapted — ragged rows are preserved, column
 *   consistency is validator/RFC-3103 work.
 *
 * Identity and immutability:
 * - `NodeId`s are minted locally per `canonicalizeProfile` call, starting at
 *   `n1`, container-first in generation order. DOM ids are never reused.
 * - All output (nodes, issue lists, result object, profile) is frozen, and
 *   `validateProfileNode` runs immediately after output.
 *
 * Module constraints:
 * - Depends only on `src/profile` (DOM-free domain model) and the local
 *   adapter contract. No linkedom/jsdom imports, no rules, source adapters,
 *   exporters, URL resolution or network access.
 * - No host globals; no module-level mutable state — one `Canonicalizer`
 *   instance per run, so concurrent runs cannot interfere.
 */

import {
	createBlockquoteNode,
	createCalloutNode,
	createCodeBlockNode,
	createCodeInlineNode,
	createDocumentNode,
	createFigureNode,
	createFootnoteRefNode,
	createHeadingNode,
	createImageNode,
	createLinkNode,
	createListItemNode,
	createListNode,
	createMathBlockNode,
	createMathInlineNode,
	createMediaNode,
	createNodeId,
	createParagraphNode,
	createSubscriptNode,
	createSuperscriptNode,
	createTableNode,
	createTextNode,
	createUnknownBlockNode,
	createUnknownInlineNode,
	withNodeProvenanceRefs,
	type NodeId,
	type ProfileBlockNode,
	type ProfileDocumentNode,
	type ProfileHeadingLevel,
	type ProfileInlineNode,
	type ProfileListItemNode,
	type ProfileMediaSource,
	type ProfileNode,
	type ProfileTableCell,
	type ProfileTableRow
} from '../../profile/nodes';
import {
	EMPTY_PROVENANCE_SUMMARY,
	recordDomSourceEvidence,
	recordExtractorFallbackEvidence,
	recordHandlerInvocation,
	summarizeProvenance,
	type ProvenanceEntry,
	type ProvenanceMode,
	type ProvenanceSummary,
	type ProvenanceStore
} from '../../diagnostics/provenance-recorders';
import {
	validateProfileNode,
	type ProfileValidationIssue
} from '../../profile/validation/validator';
import { createDocumentProfile, type DocumentMetadata, type FrozenDocumentProfile } from '../../profile/document';
import type { FootnoteDefinition } from '../../profile/references';
import { findLeakedDomAttributeKeys, isProfileAcceptableUrl } from '../../profile/security';
import type {
	CanonicalDomNode,
	CanonicalElementSemantics,
	DomCanonicalizerAdapter
} from './dom-adapter';
import {
	CanonicalResourceBudget,
	clipForMessage,
	collectBoundedRawText,
	resolveCanonicalLimits,
	type CanonicalResourceExceededCode,
	type CanonicalResourceLimits,
	type ResolvedCanonicalLimits
} from './canonical-limits';
import { INLINE_ELEMENTS } from '../../constants';

/** Content slot the visitor is currently writing into. */
export type ProfileSlot = 'block' | 'inline';

/**
 * Stable machine-readable issue codes for canonicalization decisions that
 * must not be silent. Codes are part of the public contract.
 */
export type CanonicalizationIssueCode =
	/** An unknown element was found but no `onUnknownNode` callback was configured. */
	| 'unknown-node-without-handler'
	/** The `onUnknownNode` callback returned `undefined` for an unknown element. */
	| 'unknown-node-unhandled'
	| 'internal-link-target-missing'
	/** A block-producing element appeared in an inline slot and was not handled. */
	| 'illegal-block-in-inline-slot'
	/** The handler returned a node kind that is illegal in the requested slot. */
	| 'handler-illegal-node-kind'
	/** The adapter produced a structurally invalid port node. */
	| 'invalid-adapter-node'
	/** The adapter produced element semantics with an invalid shape or value. */
	| 'invalid-adapter-semantics'
	/** The adapter provided a link `href` / image `src` the Profile URL policy rejects. */
	| 'unsafe-adapter-url'
	/** A DOM attribute-shaped key (class, style, data-, on-prefixed) reached the Profile backstop. */
	| 'leaked-dom-attribute'
	/** A callout carried a `calloutKind` outside the closed Profile set. */
	| 'invalid-callout-kind'
	/** A callout carried a `title` that is not a non-empty string; the field was dropped. */
	| 'invalid-callout-title'
	/** A callout carried a `fold` marker outside the closed `-`/`+` set; the field was dropped. */
	| 'invalid-callout-fold'
	/** A footnote reference carried an empty reference id. */
	| 'invalid-footnote-reference'
	/** A heading carried a level outside the closed 1-6 range. */
	| 'invalid-heading-level'
	/** Content appeared directly inside a list outside an `<li>` and could not be represented. */
	| 'invalid-list-child'
	/** Content appeared directly inside a table row outside a cell and could not be represented. */
	| 'invalid-table-row-child'
	/** Content inside a table (e.g. `<caption>`) has no slot in the table node shape. */
	| 'unrepresentable-table-child'
	/** RFC-3203 Story C: the content tree exceeded the maximum depth. */
	| 'resource-depth-exceeded'
	/** RFC-3203 Story C: the run exceeded the maximum visited node count. */
	| 'resource-node-count-exceeded'
	/** RFC-3203 Story C: the run exceeded the cumulative text volume. */
	| 'resource-text-volume-exceeded'
	/** RFC-3203 Story C: further issues were suppressed after the issue-count cap. */
	| 'resource-issue-count-exceeded';

/** One frozen canonicalization issue with a stable code and human message. */
export interface CanonicalizationIssue {
	readonly code: CanonicalizationIssueCode;
	/** Slot the visitor was writing into when the issue occurred. */
	readonly slot: ProfileSlot;
	/** Lowercased tag name of the offending element, when known. */
	readonly tagName: string | undefined;
	readonly message: string;
}

/**
 * Context handed to the unknown-node callback. The callback receives the
 * adapted node, the slot it must produce legal nodes for, a local `NodeId`
 * mint (ids continue the caller's `n1…` sequence), and the visitor's own
 * recursive walkers so handlers can build subtrees without re-implementing
 * inline/block rules. Callbacks never receive raw DOM attributes — only the
 * port shape and its restricted semantic roles.
 */
export interface UnknownNodeContext {
	readonly node: CanonicalDomNode;
	readonly slot: ProfileSlot;
	/** Mint the next `NodeId` from this canonicalizer run's sequence. */
	readonly mintNodeId: () => NodeId;
	/** Canonicalize a node list into inline-legal nodes. */
	readonly canonicalizeInline: (nodes: readonly CanonicalDomNode[]) => readonly ProfileInlineNode[];
	/** Canonicalize a node list into block-legal nodes. */
	readonly canonicalizeBlock: (nodes: readonly CanonicalDomNode[]) => readonly ProfileBlockNode[];
}

/**
 * Explicit handler for elements this canonicalizer does not know. May return
 * one node, several nodes, or `undefined` (= "not handled", which becomes a
 * typed issue). Returned nodes must be legal for `context.slot`; illegal
 * kinds are reported, not repaired.
 */
export type UnknownNodeHandler = (
	context: UnknownNodeContext
) => ProfileNode | readonly ProfileNode[] | undefined;

/** Options for one canonicalizer run. */
export interface CanonicalizerOptions {
	/**
	 * RFC-5102 Story C: shared node-id sequence for nested canonicalizer
	 * runs. By default every run mints its own `n1, n2, …` sequence — but
	 * when a DOM-facing caller canonicalizes several subtrees whose nodes
	 * end up in one Profile (e.g. footnote definition contents alongside
	 * the main content tree), it must supply one shared sequence so the
	 * exported Profile never contains duplicate node ids. The sequence only
	 * ever yields positive integers, so the canonical `n[1-9][0-9]*` wire
	 * format is preserved; omitting it keeps the documented per-run behavior.
	 */
	readonly nodeIdSequence?: NodeIdSequence;
	/** Required before any unknown element can be consumed. */
	readonly onUnknownNode?: UnknownNodeHandler;
	/** RFC-3203 Story C resource limits; documented defaults when omitted. */
	readonly limits?: CanonicalResourceLimits;
	/**
	 * RFC-5102 Story C production wiring: caller-supplied metadata claims
	 * (DOM-free claim records, already sanitized) written onto the profile's
	 * metadata layer. The canonicalizer itself never reads the DOM for
	 * metadata; the DOM-facing host integration owns claim extraction.
	 */
	readonly metadata?: DocumentMetadata;
	/**
	 * RFC-5102 Story C production wiring: caller-supplied footnote
	 * definitions (RFC-3102 shape). When present, the definitions are
	 * attached to the profile's `footnotes` collection so the exporter
	 * resolves `footnoteRef` labels; the RFC-3103 validator fail-closed
	 * checks the collection (including dangling references) at the export
	 * boundary. Definitions must only reference nodes minted by this run
	 * (or carry engine-minted ids).
	 */
	readonly footnotes?: readonly FootnoteDefinition[];
	/**
	 * RFC-3302 Story C provenance wiring. When supplied, the canonicalizer
	 * records DOM-source, extractor/API-fallback and handler-invocation
	 * evidence into the injected store, attaches stable entry ids to the
	 * Profile nodes that finally adopted each piece of evidence (full mode
	 * only — summary mode must not leave dangling refs), and populates the
	 * profile's provenance registry. Omitted: no provenance, empty summary.
	 */
	readonly provenance?: CanonicalizerProvenanceOptions;
}

/** Which non-DOM path (if any) supplied the content being canonicalized. */
export interface CanonicalAdoptedSource {
	readonly kind: 'dom' | 'extractor' | 'api' | 'fallback';
	/** Stable extractor/rule id for non-DOM sources, when known. */
	readonly sourceId?: string;
	/** CSS selector summary, when one was involved. */
	readonly selector?: string;
	/** Bounded summary of the adoption (never full original content). */
	readonly summary?: string;
	/** Whether the DOM path missed and this source recovered it. */
	readonly fallback?: boolean;
}

/** RFC-3302 Story C provenance options for one canonicalizer run. */
export interface CanonicalizerProvenanceOptions {
	/** The caller-injected DOM-free provenance store. */
	readonly store: ProvenanceStore;
	/** `full` (default) records entries and attaches refs; `summary` only counts. */
	readonly mode?: ProvenanceMode;
	/** Stable handler id for `onUnknownNode` invocations. */
	readonly handlerId?: string;
	/** Content source adopted for this run; recorded against the document root. */
	readonly adoptedSource?: CanonicalAdoptedSource;
}

/**
 * RFC-5102 Story C: externally shareable node-id counter for canonicalizer
 * runs whose output nodes must coexist in one Profile (see
 * {@link CanonicalizerOptions.nodeIdSequence}). One monotonic sequence of
 * positive integers; no host globals, no metaprogramming.
 */
export interface NodeIdSequence {
	/** Yield the next positive integer in the sequence. */
	next(): number;
}

/** Create a fresh {@link NodeIdSequence} starting at 1. */
export function createNodeIdSequence(): NodeIdSequence {
	let counter = 0;
	return {
		next(): number {
			counter += 1;
			return counter;
		}
	};
}

/** Frozen result of one `canonicalizeProfile` run. */
export interface CanonicalizationResult {
	/** The `document` root node (frozen). Always present, even with issues. */
	readonly root: ProfileDocumentNode;
	/** Full (currently metadata-less) frozen document profile wrapping `root`. */
	readonly profile: FrozenDocumentProfile;
	/** Canonicalization issues; empty when every decision was representable. */
	readonly issues: readonly CanonicalizationIssue[];
	/**
	 * RFC-3302 Story C: the profile provenance registry — the run's recorded
	 * entries in full mode, empty in summary mode or when provenance was not
	 * wired. Node/claim `provenanceRefs` resolve against this registry.
	 */
	readonly provenance: readonly ProvenanceEntry[];
	/**
	 * RFC-3302 Story C: minimal count-only explainability summary. Always
	 * present — even with full provenance disabled — and carrying no evidence
	 * text, selectors, or locations.
	 */
	readonly provenanceSummary: Readonly<ProvenanceSummary>;
	/** Result of `validateProfileNode(root)` run immediately after output. */
	readonly validation: {
		readonly ok: boolean;
		readonly issues: readonly ProfileValidationIssue[];
	};
	/** RFC-3203 Story C: gates that tripped (frozen, first-trip order). */
	readonly exceededLimits: readonly CanonicalResourceExceededCode[];
	/** RFC-3203 Story C: the resolved, auditable limit set this run used. */
	readonly limits: ResolvedCanonicalLimits;
}

const INLINE_KINDS: ReadonlySet<string> = new Set([
	'text',
	'emphasis',
	'strong',
	'delete',
	'subscript',
	'superscript',
	'codeInline',
	'mathInline',
	'link',
	'image',
	'break',
	'footnoteRef',
	'unknownInline'
]);

const BLOCK_KINDS: ReadonlySet<string> = new Set([
	'heading',
	'paragraph',
	'blockquote',
	'list',
	'codeBlock',
	'mathBlock',
	'table',
	'figure',
	'media',
	'callout',
	'thematicBreak',
	'unknownBlock'
]);

/** Tags the visitor maps onto block structures by name (semantics may add more). */
export const BLOCK_STRUCTURE_TAGS: ReadonlySet<string> = new Set([
	'p',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'blockquote',
	'ul',
	'ol',
	'table',
	'figure',
	'pre'
]);

/** Tags the visitor treats as structural, content-free table scaffolding. */
const TABLE_SCAFFOLD_TAGS: ReadonlySet<string> = new Set(['colgroup', 'col']);

/** HTML space characters that collapse in ordinary text. */
const HTML_WHITESPACE_RUN = /[ \t\n\r\f]+/g;

/** Non-content node kinds skipped by the visitor (no semantic content). */
function isNonContentKind(kind: CanonicalDomNode['kind']): boolean {
	return kind === 'comment' || kind === 'processing-instruction' || kind === 'document-type';
}

function isTextKind(kind: CanonicalDomNode['kind']): boolean {
	return kind === 'text' || kind === 'cdata-section';
}

/** Collapse HTML whitespace runs to a single space (ordinary text only). */
function collapseWhitespace(value: string): string {
	return value.replace(HTML_WHITESPACE_RUN, ' ');
}

/** Narrow one handler-returned node to a legal inline node, or `undefined`. */
function asLegalInline(node: ProfileNode): ProfileInlineNode | undefined {
	return INLINE_KINDS.has(node.kind) ? (node as ProfileInlineNode) : undefined;
}

/** Narrow one handler-returned node to a legal block node, or `undefined`. */
function asLegalBlock(node: ProfileNode): ProfileBlockNode | undefined {
	return BLOCK_KINDS.has(node.kind) ? (node as ProfileBlockNode) : undefined;
}

/** Does this tag name map onto a heading level (h1…h6)? */
function headingLevelFromTag(tagName: string): ProfileHeadingLevel | undefined {
	const digit = tagName.length === 2 && tagName[0] === 'h' ? tagName[1] : undefined;
	if (digit !== undefined && digit >= '1' && digit <= '6') {
		return Number(digit) as ProfileHeadingLevel;
	}
	return undefined;
}

/** Semantic roles that are block-producing regardless of tag name. */
const BLOCK_SEMANTIC_ROLES: ReadonlySet<string> = new Set([
	'heading',
	'list',
	'code-block',
	'math-block',
	'callout',
	'video'
]);

/** Semantic roles legal in inline slots. */
const INLINE_SEMANTIC_ROLES: ReadonlySet<string> = new Set([
	'link',
	'image',
	'code-inline',
	'math-inline',
	'footnote-ref',
	'subscript',
	'superscript'
]);

/** Inline HTML joins its neighboring text rather than opening a paragraph. */
const INLINE_FLOW_TAGS: ReadonlySet<string> = new Set([
	...INLINE_ELEMENTS,
	's',
	'strike'
]);

/** Structural descendants that keep a list item in block context. */
const LIST_ITEM_BLOCK_TAGS: ReadonlySet<string> = new Set([
	'li',
	'dl',
	'dt',
	'dd',
	'thead',
	'tbody',
	'tfoot',
	'tr',
	'hr',
	'figcaption'
]);

/** The closed Profile callout kind set (mirrors `ProfileCalloutKind`). */
const CALLOUT_KINDS: ReadonlySet<string> = new Set([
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
]);

/** The closed callout fold marker set (`-` collapsed / `+` open). */
const CALLOUT_FOLDS: ReadonlySet<string> = new Set(['-', '+']);

/** Is this element block-producing by tag or by semantic role? */
export function isBlockProducingElement(
	element: CanonicalDomNode,
	semantics: CanonicalElementSemantics | undefined
): boolean {
	if (semantics !== undefined && BLOCK_SEMANTIC_ROLES.has(semantics.role)) {
		return true;
	}
	return BLOCK_STRUCTURE_TAGS.has(element.tagName ?? '');
}

/** Detect structural content below a list item before choosing its slot. */
function hasListItemBlockDescendant(nodes: readonly CanonicalDomNode[]): boolean {
	for (const node of nodes) {
		if (node.kind !== 'element') continue;
		const semantics = node.semantics;
		if (isBlockProducingElement(node, semantics) || LIST_ITEM_BLOCK_TAGS.has(node.tagName ?? '') || semantics?.role === 'table-cell') {
			return true;
		}
		if (hasListItemBlockDescendant(node.childNodes)) return true;
	}
	return false;
}

/** Style wrappers stay inline only when their subtree has no block content. */
function hasBlockProducingDescendant(nodes: readonly CanonicalDomNode[]): boolean {
	for (const node of nodes) {
		if (node.kind !== 'element') continue;
		if (isBlockProducingElement(node, node.semantics) || hasBlockProducingDescendant(node.childNodes)) {
			return true;
		}
	}
	return false;
}

/** One adapted table row plus whether it came from a `<thead>` group. */
interface AdaptedTableRow {
	readonly cells: readonly { readonly cell: ProfileTableCell; readonly header: boolean }[];
	readonly inHead: boolean;
}

/** Per-run visitor. One instance per `canonicalizeProfile` call. */
class Canonicalizer {
	private readonly anchorTargets = new Map<string, NodeId>();

	private rememberAnchor(element: CanonicalDomNode, nodes: readonly ProfileNode[]): void {
		const first = nodes[0];
		if (element.anchor !== undefined && first !== undefined && !this.anchorTargets.has(element.anchor)) {
			this.anchorTargets.set(element.anchor, first.id);
		}
	}

	/** Resolve fragment references only against nodes that survived canonicalization. */
	resolveInternalLinks(root: ProfileDocumentNode): ProfileDocumentNode {
		const ids = new Set<NodeId>();
		const mapInline = (node: ProfileInlineNode, transform: (value: ProfileNode) => ProfileNode): ProfileInlineNode => {
			const mapped = asLegalInline(mapNode(node, transform));
			if (mapped === undefined) throw new Error('internal link mapping changed an inline slot');
			return mapped;
		};
		const mapBlock = (node: ProfileBlockNode, transform: (value: ProfileNode) => ProfileNode): ProfileBlockNode => {
			const mapped = asLegalBlock(mapNode(node, transform));
			if (mapped === undefined) throw new Error('internal link mapping changed a block slot');
			return mapped;
		};
		const mapNode = (node: ProfileNode, transform: (value: ProfileNode) => ProfileNode): ProfileNode => {
			switch (node.kind) {
				case 'document': case 'unknownBlock': case 'unknownInline':
					return transform(Object.freeze({ ...node, children: Object.freeze(node.children.map(child => mapNode(child, transform))) }));
				case 'paragraph': case 'heading': case 'emphasis': case 'strong': case 'delete': case 'subscript': case 'superscript': case 'link':
					return transform(Object.freeze({ ...node, children: Object.freeze(node.children.map(child => mapInline(child, transform))) }));
				case 'blockquote': case 'callout': case 'listItem':
					return transform(Object.freeze({ ...node, children: Object.freeze(node.children.map(child => mapBlock(child, transform))) }));
				case 'figure':
					return transform(Object.freeze({ ...node, children: Object.freeze(node.children.map(child => mapBlock(child, transform))),
						...(node.caption === undefined ? {} : { caption: Object.freeze(node.caption.map(child => mapInline(child, transform))) }) }));
				case 'list':
					return transform(Object.freeze({ ...node, items: Object.freeze(node.items.map(item => { const mapped = mapNode(item, transform); if (mapped.kind !== 'listItem') throw new Error('internal link mapping changed a list item'); return mapped; })) }));
				case 'table':
					return transform(Object.freeze({ ...node,
						header: Object.freeze(node.header.map(cell => Object.freeze(cell.map(child => mapInline(child, transform))))),
						rows: Object.freeze(node.rows.map(row => Object.freeze(row.map(cell => Object.freeze(cell.map(child => mapInline(child, transform))))))) }));
				default: return transform(node);
			}
		};
		mapNode(root, node => { ids.add(node.id); return node; });
		const mapped = mapNode(root, node => {
			if (node.kind !== 'link' || !node.href.startsWith('#') || node.href.length < 2) return node;
			let fragment = node.href.slice(1);
			try { fragment = decodeURIComponent(fragment); } catch { /* Preserve malformed percent escapes literally. */ }
			const targetId = this.anchorTargets.get(fragment);
			if (targetId !== undefined && ids.has(targetId)) {
				return Object.freeze({ ...node, targetId, href: `#h2w-node-${targetId}` });
			}
			this.report('internal-link-target-missing', 'inline', 'a', 'An internal link target was unavailable; its readable content was retained.');
			return createUnknownInlineNode(node.id, 'internal-link-target-missing', node.children, node.location);
		});
		if (mapped.kind !== 'document') throw new Error('internal link mapping changed the root');
		return mapped;
	}

	private readonly issues: CanonicalizationIssue[] = [];
	private nextId = 0;
	/** RFC-5102 Story C: node-id source — shared when the caller supplied one. */
	private readonly idSequence: NodeIdSequence | undefined;
	private readonly handler: UnknownNodeHandler | undefined;
	private readonly resourceLimits: ResolvedCanonicalLimits;
	private readonly budget: CanonicalResourceBudget;
	/** Depth of the node list currently being canonicalized. */
	private currentDepth = 0;
	private droppedIssueCount = 0;
	/** RFC-3302 Story C provenance wiring; `undefined` = no provenance. */
	private readonly provenance: CanonicalizerProvenanceOptions | undefined;
	private readonly provenanceFull: boolean;
	private readonly summaryRecords: { readonly source: ProvenanceEntry['source']; readonly status: ProvenanceEntry['status'] }[] = [];
	/** Memoized (tag|role) -> entry id, so identical adoptions share one ref. */
	private readonly domRefCache = new Map<string, string>();
	private readonly handlerRefCache = new Map<string, string>();

	constructor(
		handler: UnknownNodeHandler | undefined,
		limits?: CanonicalResourceLimits,
		provenance?: CanonicalizerProvenanceOptions,
		nodeIdSequence?: NodeIdSequence
	) {
		this.handler = handler;
		this.idSequence = nodeIdSequence;
		this.resourceLimits = resolveCanonicalLimits(limits);
		this.budget = new CanonicalResourceBudget(this.resourceLimits);
		this.provenance = provenance;
		this.provenanceFull = provenance !== undefined && (provenance.mode ?? 'full') === 'full';
	}

	/** Mint the next `NodeId` (`n1`, `n2`, …) in generation order. */
	mintNodeId(): NodeId {
		if (this.idSequence !== undefined) {
			// Shared sequences only produce canonical positive integers.
			const shared = createNodeId(`n${this.idSequence.next()}`);
			if (!shared.ok) {
				throw new Error('canonicalizer failed to mint a node id from the shared sequence');
			}
			return shared.id;
		}
		this.nextId += 1;
		const minted = createNodeId(`n${this.nextId}`);
		// Unreachable: the counter only produces canonical positive integers.
		if (!minted.ok) {
			throw new Error(`canonicalizer failed to mint node id n${this.nextId}`);
		}
		return minted.id;
	}

	/** RFC-3203 Story C: gates that tripped, frozen, in first-trip order. */
	exceededLimits(): readonly CanonicalResourceExceededCode[] {
		return this.budget.exceeded();
	}

	/** RFC-3203 Story C: the resolved, auditable limit set of this run. */
	limits(): ResolvedCanonicalLimits {
		return this.resourceLimits;
	}

	/**
	 * Record one typed issue. Public so the module-level entry point can
	 * feed the RFC-3203 Story B attribute backstop into the same channel.
	 * Story C bounds the channel itself: messages and tag names are clipped
	 * and issues beyond `maxIssues` are counted, not stored (surfaced once
	 * as `resource-issue-count-exceeded` at finalize time).
	 */
	report(
		code: CanonicalizationIssueCode,
		slot: ProfileSlot,
		tagName: string | undefined,
		message: string
	): void {
		if (this.issues.length >= this.resourceLimits.maxIssues) {
			this.droppedIssueCount += 1;
			return;
		}
		this.issues.push(
			Object.freeze({
				code,
				slot,
				tagName:
					tagName === undefined
						? undefined
						: clipForMessage(tagName, this.resourceLimits.maxIssueMessageLength),
				message: clipForMessage(message, this.resourceLimits.maxIssueMessageLength)
			})
		);
	}

	/** Trip one hard resource gate: record the issue and stop traversal. */
	private tripResource(code: CanonicalResourceExceededCode, message: string): void {
		this.budget.trip(code);
		this.report(code, 'block', undefined, message);
	}

	/** Clip + collapse a quoted text snippet for issue messages. */
	private quotedText(value: string): string {
		const clipped = clipForMessage(value, this.resourceLimits.maxIssueMessageLength);
		return collapseWhitespace(clipped).trim();
	}

	/** Accept one text value within the text-volume budget (may truncate). */
	private acceptText(value: string): string {
		const allowed = this.budget.allowText(value.length);
		if (allowed < value.length) {
			this.tripResource(
				'resource-text-volume-exceeded',
				`cumulative text volume exceeded ${this.resourceLimits.maxTextLength} characters; remaining text content was omitted`
			);
		}
		return value.slice(0, allowed);
	}

	/**
	 * Verbatim subtree text within the remaining budget (cycle-safe). The
	 * scan counts every visited node against the same shared `maxNodes`
	 * budget as the walker, so wide or repeated `<pre>`-style subtrees
	 * cannot multiply total work beyond one budget; each truncation cause
	 * maps to its own typed issue.
	 */
	private boundedRawText(element: CanonicalDomNode): string {
		const collected = collectBoundedRawText(element, {
			maxChars: this.budget.remainingText(),
			maxNodes: this.budget.remainingNodes(),
			maxDepth: this.resourceLimits.maxDepth,
			onVisitNode: (): boolean => this.budget.tryConsumeNode()
		});
		if (collected.truncated) {
			if (collected.reason === 'depth') {
				this.tripResource(
					'resource-depth-exceeded',
					`content tree exceeded maximum depth ${this.resourceLimits.maxDepth}; deeper content was omitted`
				);
			} else if (collected.reason === 'nodes') {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
			} else {
				this.tripResource(
					'resource-text-volume-exceeded',
					`cumulative text volume exceeded ${this.resourceLimits.maxTextLength} characters; remaining text content was omitted`
				);
			}
		}
		// The scan already capped the text at the remaining budget; charge it
		// even after a mid-scan gate trip so the accepted prefix is not lost
		// (acceptText refuses once any gate has tripped).
		this.budget.chargeText(collected.text.length);
		return collected.text;
	}

	/**
	 * Read and defensively validate an element's restricted semantics.
	 * Reports `invalid-adapter-semantics` and returns `undefined` when the
	 * adapter produced an invalid shape or value; tag-based fallback then
	 * applies where one exists.
	 */
	private readSemantics(element: CanonicalDomNode): CanonicalElementSemantics | undefined {
		const semantics = element.semantics;
		if (semantics === undefined) return undefined;
		const tag = element.tagName;
		const role = semantics.role;
		let valid = false;
		switch (role) {
			case 'heading':
				valid = Number.isInteger(semantics.level) && semantics.level >= 1 && semantics.level <= 6;
				break;
			case 'list':
				valid = typeof semantics.ordered === 'boolean' && (semantics.start === undefined ||
					(semantics.ordered && Number.isInteger(semantics.start) && semantics.start >= 0 && semantics.start <= 999_999_999));
				break;
			case 'link':
				valid = typeof semantics.href === 'string' &&
					isProfileAcceptableUrl(semantics.href, 'href') &&
					(semantics.title === undefined || typeof semantics.title === 'string');
				if (!valid && typeof semantics.href === 'string') {
					this.report(
						'unsafe-adapter-url',
						'inline',
						tag,
						`adapter provided a link href on <${tag ?? '?'}> that the Profile URL policy rejects and it was dropped`
					);
					return undefined;
				}
				break;
			case 'image':
				valid = typeof semantics.src === 'string' &&
					isProfileAcceptableUrl(semantics.src, 'src') &&
					(semantics.alt === undefined || typeof semantics.alt === 'string') &&
					(semantics.title === undefined || typeof semantics.title === 'string');
				if (!valid && typeof semantics.src === 'string') {
					this.report(
						'unsafe-adapter-url',
						'inline',
						tag,
						`adapter provided an image src on <${tag ?? '?'}> that the Profile URL policy rejects and it was dropped`
					);
					return undefined;
				}
				break;
			case 'video': {
				// RFC-6201 canonical media contract: validate the closed evidence
				// shape, then fail closed per URL — source candidates rejected by
				// the Profile URL policy are dropped one by one, and a video whose
				// candidates are all rejected (or whose list was empty) is dropped
				// entirely rather than built as an empty media node.
				const rawSources = semantics.sources;
				if (!Array.isArray(rawSources) || rawSources.length === 0 ||
					typeof semantics.controls !== 'boolean' ||
					(semantics.poster !== undefined && typeof semantics.poster !== 'string')) {
					break; // invalid-adapter-semantics below
				}
				const sources: ProfileMediaSource[] = [];
				let rejected = 0;
				for (const candidate of rawSources) {
					if (typeof candidate !== 'object' || candidate === null) continue;
					const record = candidate as { readonly src?: unknown; readonly type?: unknown };
					if (typeof record.src !== 'string' || record.src === '') continue;
					if (!isProfileAcceptableUrl(record.src, 'src')) {
						rejected += 1;
						continue;
					}
					sources.push(typeof record.type === 'string' && record.type !== ''
					? { src: record.src, type: record.type }
					: { src: record.src });
				}
				if (sources.length === 0) {
					this.report(
						'unsafe-adapter-url',
						'block',
						tag,
						`adapter provided video sources on <${tag ?? '?'}> that the Profile URL policy rejects and the element was dropped`
					);
					return undefined;
				}
				let poster: string | undefined = semantics.poster;
				if (poster !== undefined && !isProfileAcceptableUrl(poster, 'src')) {
					this.report(
						'unsafe-adapter-url',
						'block',
						tag,
						`adapter provided a poster URL on <${tag ?? '?'}> that the Profile URL policy rejects and the field was dropped`
					);
					poster = undefined;
				}
				if (rejected > 0) {
					this.report(
						'unsafe-adapter-url',
						'block',
						tag,
						`adapter provided ${rejected} video source URL(s) on <${tag ?? '?'}> outside the Profile URL policy; they were dropped`
					);
				}
				return {
					role: 'video',
					sources,
					controls: semantics.controls,
					...(poster === undefined ? {} : { poster })
				};
			}
			case 'table-cell':
				valid = typeof semantics.header === 'boolean';
				break;
			case 'code-block':
				valid = typeof semantics.value === 'string' &&
					(semantics.language === undefined || typeof semantics.language === 'string');
				break;
			case 'code-inline':
				valid = typeof semantics.value === 'string';
				break;
			case 'math-block':
				valid = typeof semantics.value === 'string';
				break;
			case 'math-inline':
				valid = typeof semantics.value === 'string';
				break;
			case 'footnote-ref':
				valid = typeof semantics.reference === 'string' && semantics.reference.length > 0;
				if (valid) break;
				this.report(
					'invalid-footnote-reference',
					'inline',
					tag,
					`footnote reference on <${tag ?? '?'}> carried an empty reference id and was dropped`
				);
				return undefined;
			case 'subscript':
			case 'superscript':
				// Typographic shift roles carry no extra fields; children are
				// canonicalized inline by the descendInline handler below.
				valid = true;
				break;
			case 'callout':
				valid = typeof semantics.calloutKind === 'string' &&
					CALLOUT_KINDS.has(semantics.calloutKind);
				if (valid) break;
				this.report(
					'invalid-callout-kind',
					'block',
					tag,
					`callout <${tag ?? '?'}> carried kind '${String(semantics.calloutKind)}' outside the closed callout kind set and was dropped`
				);
				return undefined;
			default:
				valid = false;
				break;
		}
		if (!valid) {
			this.report(
				'invalid-adapter-semantics',
				'block',
				tag,
				`adapter produced invalid '${role}' semantics for element <${tag ?? '?'}>`
			);
			return undefined;
		}
		return semantics;
	}

	/**
	 * Recurse one level deeper in block context. Story C: the depth gate is
	 * checked *before* recursing, so a hostile deep or cyclic pseudo-tree
	 * can neither overflow the stack nor loop forever. Once the budget is
	 * exhausted every call returns an empty list.
	 */
	private descendBlock(nodes: readonly CanonicalDomNode[]): ProfileBlockNode[] {
		if (this.budget.exhausted) return [];
		if (this.currentDepth + 1 > this.resourceLimits.maxDepth) {
			this.tripResource(
				'resource-depth-exceeded',
				`content tree exceeded maximum depth ${this.resourceLimits.maxDepth}; deeper content was omitted`
			);
			return [];
		}
		this.currentDepth += 1;
		try {
			return this.canonicalizeBlock(nodes);
		} finally {
			this.currentDepth -= 1;
		}
	}

	/** Recurse one level deeper in inline context (Story C depth gate).
	 * `preserveWhitespace`/`preserveBlockBoundaries` are table-cell-only
	 * flags (RFC-5102 Story C): cells render as a single line, so raw
	 * spacing between br/p/div boundaries must survive canonicalization. */
	private descendInline(
		nodes: readonly CanonicalDomNode[],
		preserveWhitespace = false,
		preserveBlockBoundaries = false,
		trimEdges = true
	): ProfileInlineNode[] {
		if (this.budget.exhausted) return [];
		if (this.currentDepth + 1 > this.resourceLimits.maxDepth) {
			this.tripResource(
				'resource-depth-exceeded',
				`content tree exceeded maximum depth ${this.resourceLimits.maxDepth}; deeper content was omitted`
			);
			return [];
		}
		this.currentDepth += 1;
		try {
			return this.canonicalizeInline(nodes, preserveWhitespace, preserveBlockBoundaries, trimEdges);
		} finally {
			this.currentDepth -= 1;
		}
	}

	// -- RFC-3302 Story C: provenance ---------------------------------------

	/**
	 * Record and memoize one DOM-source adoption entry. The entry is always
	 * recorded (summary mode needs the counts), but its id is only returned
	 * in full mode — refs attached in summary mode would dangle against the
	 * empty registry. Rejected records (budget/shape) yield `undefined` and
	 * callers simply omit the ref; recording is total.
	 */
	private domRef(element: CanonicalDomNode, role: string): string | undefined {
		if (this.provenance === undefined) return undefined;
		const tag = element.tagName ?? '?';
		const key = `${tag}|${role}`;
		const cached = this.domRefCache.get(key);
		if (cached !== undefined) return this.provenanceFull ? cached : undefined;
		if (!this.provenanceFull) {
			this.summaryRecords.push({ source: 'dom', status: 'exact' });
			return undefined;
		}
		const id = recordDomSourceEvidence(this.provenance.store, {
			selector: tag,
			evidence: [{ kind: 'rule-input', summary: `<${tag}> adopted as ${role}` }]
		});
		if (id !== undefined) this.domRefCache.set(key, id);
		return this.provenanceFull ? id : undefined;
	}

	/** Record and memoize one handler-invocation entry; full-mode ref only. */
	private handlerRef(tagName: string, slot: ProfileSlot): string | undefined {
		if (this.provenance === undefined) return undefined;
		const key = `${tagName}|${slot}`;
		const cached = this.handlerRefCache.get(key);
		if (cached !== undefined) return this.provenanceFull ? cached : undefined;
		if (!this.provenanceFull) {
			this.summaryRecords.push({ source: 'rule', status: 'reconstructed' });
			return undefined;
		}
		const id = recordHandlerInvocation(this.provenance.store, {
			handlerId: this.provenance.handlerId ?? 'canonicalizer.onUnknownNode',
			tagName,
			outputSummary: `reconstructed <${tagName}> in ${slot} context`
		});
		if (id !== undefined) this.handlerRefCache.set(key, id);
		return this.provenanceFull ? id : undefined;
	}

	/** Attach a ref (when present) to an adopted node. */
	private static attach<T extends ProfileNode>(node: T, ref: string | undefined): T {
		return ref === undefined ? node : withNodeProvenanceRefs(node, [ref]);
	}

	/**
	 * Record the run-level adopted content source and return its ref
	 * (full mode only), for the document root node.
	 */
	private adoptedSourceRef(): string | undefined {
		const provenance = this.provenance;
		if (provenance === undefined) return undefined;
		const adopted = provenance.adoptedSource;
		if (adopted === undefined) return undefined;
		let id: string | undefined;
		if (adopted.kind === 'dom') {
			if (!this.provenanceFull) {
				this.summaryRecords.push({ source: 'dom', status: 'exact' });
				return undefined;
			}
			id = recordDomSourceEvidence(provenance.store, {
				stage: 'find',
				...(adopted.selector !== undefined ? { selector: adopted.selector } : {}),
				evidence: adopted.summary === undefined ? undefined : [{ kind: 'text', summary: adopted.summary }]
			});
		} else {
			if (!this.provenanceFull) {
				this.summaryRecords.push({
					source: adopted.kind === 'api' ? 'api' : 'extractor',
					status: 'reconstructed'
				});
				return undefined;
			}
			id = recordExtractorFallbackEvidence(provenance.store, {
				sourceKind: adopted.kind === 'api' ? 'api' : 'extractor',
				extractorId: adopted.sourceId ?? 'unknown-extractor',
				fallback: adopted.fallback ?? adopted.kind === 'fallback',
				stage: 'find',
				...(adopted.selector !== undefined ? { selector: adopted.selector } : {}),
				evidence: adopted.summary === undefined ? undefined : [{ kind: 'metadata', summary: adopted.summary }]
			});
		}
		return this.provenanceFull ? id : undefined;
	}

	/** The run's provenance registry: full mode entries, else empty. */
	provenanceEntries(): readonly ProvenanceEntry[] {
		if (this.provenance === undefined || !this.provenanceFull) return [];
		return this.provenance.store.snapshot();
	}

	/** Minimal count-only summary; always available, even without a store. */
	provenanceSummaryValue(): Readonly<ProvenanceSummary> {
		if (this.provenance === undefined) return EMPTY_PROVENANCE_SUMMARY;
		if (!this.provenanceFull) return summarizeProvenance(this.summaryRecords);
		return summarizeProvenance(this.provenance.store.snapshot());
	}

	/** Build the `document` root for an adapted host tree. */
	canonicalizeRoot(root: CanonicalDomNode): ProfileDocumentNode {
		const rootId = this.mintNodeId();
		const children = this.descendBlock(root.childNodes);
		this.rememberAnchor(root, children);
		// Story C: a tripped gate must never yield a silently empty document —
		// an explicit, bounded, validator-legal degradation node records what
		// was omitted and why.
		if (this.budget.exhausted) {
			children.push(this.createLimitSummaryNode());
		}
		// RFC-3302 Story C: the run-level adopted source (DOM, extractor/API
		// fallback) is recorded against the document root in full mode.
		return Canonicalizer.attach(
			createDocumentNode(rootId, children, root.location),
			this.adoptedSourceRef()
		);
	}

	/** One bounded, readable degradation node summarizing tripped gates. */
	private createLimitSummaryNode(): ProfileBlockNode {
		const parts = this.budget
			.exceeded()
			.map((code) => {
				switch (code) {
					case 'resource-depth-exceeded':
						return `depth limit ${this.resourceLimits.maxDepth}`;
					case 'resource-node-count-exceeded':
						return `node count limit ${this.resourceLimits.maxNodes}`;
					default:
						return `text volume limit ${this.resourceLimits.maxTextLength} characters`;
				}
			})
			.join(', ');
		const message = `Content truncated: canonicalization stopped early after exceeding ${parts}. The remaining source content was omitted to keep processing bounded; this notice replaces it so nothing is silently dropped.`;
		return createUnknownBlockNode(
			this.mintNodeId(),
			'resource-limits-exceeded',
			[
				createParagraphNode(
					this.mintNodeId(),
					[createTextNode(this.mintNodeId(), message)]
				)
			]
		);
	}

	// -- Block context ------------------------------------------------------

	/**
	 * Canonicalize a node list in block context. Structural elements yield
	 * their Profile node; a run of consecutive inline-only content (text
	 * nodes and inline-semantic elements) aggregates into one paragraph per
	 * run — so inline semantics (strong/links/code…) shared by one source
	 * run stay in one paragraph instead of being split; anything else routes
	 * to the unknown-node handler.
	 */
	canonicalizeBlock(nodes: readonly CanonicalDomNode[]): ProfileBlockNode[] {
		const blocks: ProfileBlockNode[] = [];
		// Pending inline-only source nodes, flushed as one paragraph whenever
		// a block-producing sibling interrupts the run or the list ends.
		let pendingInline: CanonicalDomNode[] = [];
		const flushInlineRun = (): void => {
			if (pendingInline.length === 0) return;
			// Container-first id order (documented Story A invariant): mint the
			// paragraph id before its inline children. Whitespace-only runs are
			// dropped without minting so id sequences stay gap-free.
			if (pendingInline.every((node) => isTextKind(node.kind) && collapseWhitespace(node.text ?? '').trim() === '')) {
				pendingInline = [];
				return;
			}
			const run = pendingInline;
			pendingInline = [];
			const paragraphId = this.mintNodeId();
			const inline = this.descendInline(run);
			if (inline.length === 0) return;
			blocks.push(createParagraphNode(paragraphId, inline));
		};

		for (const child of nodes) {
			if (this.budget.exhausted) break;
			if (!this.budget.tryConsumeNode()) {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
				break;
			}
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				pendingInline.push(child);
				continue;
			}
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'block',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape in block context`
				);
				continue;
			}
			const semantics = this.readSemantics(child);
			// Inline semantic elements join the current run instead of each
			// becoming its own paragraph, so a source run like "I use <a>…</a>
			// for …" keeps its inline semantics in one paragraph. Unknown
			// containers still route through the block-slot handler (which owns
			// the inline-only container policy).
			if (semantics !== undefined && INLINE_SEMANTIC_ROLES.has(semantics.role)) {
				pendingInline.push(child);
				continue;
			}
			// Real-world pages commonly use a root-level <em>/<strong> around a
			// loose paragraph. Treat these style nodes as part of the surrounding
			// inline run so their emphasis is retained and joins adjacent text.
			if (INLINE_FLOW_TAGS.has(child.tagName) && !hasBlockProducingDescendant([child])) {
				pendingInline.push(child);
				continue;
			}
			flushInlineRun();
			const structural = this.canonicalizeBlockElement(child, semantics);
			if (structural !== undefined) {
				this.rememberAnchor(child, structural);
				blocks.push(...structural);
				continue;
			}
			for (const node of this.handleUnknown(child, 'block')) {
				const block = asLegalBlock(node);
				if (block !== undefined) blocks.push(block);
			}
		}
		flushInlineRun();
		return blocks;
	}

	/**
	 * Canonicalize one element in block context into structural Profile
	 * nodes, or return `undefined` when the element is not structural and
	 * must route through the unknown-node handler.
	 */
	private canonicalizeBlockElement(
		element: CanonicalDomNode,
		semantics: CanonicalElementSemantics | undefined
	): readonly ProfileBlockNode[] | undefined {
		const tag = element.tagName ?? '';

		// Semantics first: an adapter may map non-standard markup (e.g. a
		// div-based heading or list) onto a semantic role.
		if (semantics?.role === 'heading') {
			return [Canonicalizer.attach(this.canonicalizeHeading(element, semantics.level as ProfileHeadingLevel), this.domRef(element, 'heading'))];
		}
		if (semantics?.role === 'list') {
			return [Canonicalizer.attach(this.canonicalizeList(element, semantics.ordered, semantics.start), this.domRef(element, 'list'))];
		}
		// Inline semantic roles (link/image/code/math/footnote) appearing
		// directly in a block slot are wrapped into one paragraph — the defined
		// block-level representation of inline content, mirroring top-level
		// text runs.
		if (semantics !== undefined && INLINE_SEMANTIC_ROLES.has(semantics.role)) {
			const paragraphId = this.mintNodeId();
			const inline = this.descendInline([element]);
			if (inline.length === 0) return [];
			return [Canonicalizer.attach(createParagraphNode(paragraphId, inline, element.location), this.domRef(element, semantics.role))];
		}
		// Verbatim block roles: values are stored exactly as adapted — no
		// whitespace collapsing, no URL or attribute re-reading.
		if (semantics?.role === 'code-block') {
			return [Canonicalizer.attach(createCodeBlockNode(this.mintNodeId(), this.acceptText(semantics.value), semantics.language, element.location), this.domRef(element, 'code-block'))];
		}
		if (semantics?.role === 'math-block') {
			return [Canonicalizer.attach(createMathBlockNode(this.mintNodeId(), this.acceptText(semantics.value), element.location), this.domRef(element, 'math-block'))];
		}
		if (semantics?.role === 'callout') {
			const calloutId = this.mintNodeId();
			const children = this.descendBlock(element.childNodes);
			// Defensive field checks (adapters must already validate): a bad
			// `title` / `fold` drops just that field, never the whole node.
			const title = semantics.title;
			const fold = semantics.fold;
			const safeTitle = typeof title === 'string' && title.trim() !== '' ? title : undefined;
			if (title !== undefined && safeTitle === undefined) {
				this.report('invalid-callout-title', 'block', tag, `callout <${tag ?? '?'}> carried an invalid title and the field was dropped`);
			}
			const safeFold = typeof fold === 'string' && CALLOUT_FOLDS.has(fold) ? fold : undefined;
			if (fold !== undefined && safeFold === undefined) {
				this.report('invalid-callout-fold', 'block', tag, `callout <${tag ?? '?'}> carried a fold marker outside {-, +} and the field was dropped`);
			}
			return [Canonicalizer.attach(
				createCalloutNode(calloutId, semantics.calloutKind, children, element.location, safeTitle, safeFold),
				this.domRef(element, 'callout')
			)];
		}
		// RFC-6201 canonical media contract: readSemantics already sanitized
		// the closed evidence set (non-empty admissible sources, optional
		// poster, controls), so the node is built verbatim here — no raw
		// attribute is re-read and no URL is parsed.
		if (semantics?.role === 'video') {
			return [Canonicalizer.attach(
				createMediaNode(this.mintNodeId(), 'video', semantics.sources, semantics.controls, semantics.poster, element.location),
				this.domRef(element, 'video')
			)];
		}

		switch (tag) {
			case 'p':
				return this.canonicalizeParagraphList(element);
			case 'h1':
			case 'h2':
			case 'h3':
			case 'h4':
			case 'h5':
			case 'h6': {
				const level = headingLevelFromTag(tag);
				if (level === undefined) break;
				return [this.canonicalizeHeading(element, level)];
			}
			case 'blockquote':
				return [this.canonicalizeBlockquote(element)];
			case 'ul':
				return [this.canonicalizeList(element, false)];
			case 'ol':
				return [this.canonicalizeList(element, true)];
			case 'table':
				return [this.canonicalizeTable(element)];
			case 'figure':
				return [this.canonicalizeFigure(element)];
			case 'pre':
				// Tag fallback: `<pre>` always produces a code block. Language
				// evidence (`data-lang`, Prism/highlight.js classes) is mapped by
				// the DOM-facing adapter onto `code-block` semantics; without it
				// the language field stays omitted.
				return [createCodeBlockNode(this.mintNodeId(), this.boundedRawText(element), undefined, element.location)];
			default:
				break;
		}
		return undefined;
	}

	/** Canonicalize one heading element; container id is minted first. */
	private canonicalizeHeading(element: CanonicalDomNode, level: ProfileHeadingLevel): ProfileBlockNode {
		const id = this.mintNodeId();
		const inline = this.descendInline(element.childNodes);
		return createHeadingNode(id, level, inline, element.location);
	}

	/** Canonicalize one blockquote element; container id is minted first. */
	private canonicalizeBlockquote(element: CanonicalDomNode): ProfileBlockNode {
		const id = this.mintNodeId();
		const children = this.descendBlock(element.childNodes);
		return createBlockquoteNode(id, children, element.location);
	}

	/** Canonicalize one `<p>` element; `[]` when it canonicalizes to empty. */
	private canonicalizeParagraphList(element: CanonicalDomNode): readonly ProfileBlockNode[] {
		const paragraph = this.canonicalizeParagraph(element);
		return paragraph === undefined ? [] : [paragraph];
	}

	private canonicalizeParagraph(element: CanonicalDomNode): ProfileBlockNode | undefined {
		const inline = this.descendInline(element.childNodes);
		if (inline.length === 0) return undefined;
		const paragraphId = this.mintNodeId();
		return createParagraphNode(paragraphId, inline, element.location);
	}

	// -- Lists ---------------------------------------------------------------

	/**
	 * Canonicalize one list. `<li>` children become list items; any other
	 * child element routes through the unknown-node handler and each legal
	 * block it produces is wrapped into its own list item (explicit handler
	 * opt-in, never a silent lift). Bare text inside a list has no slot and
	 * is reported as `invalid-list-child`.
	 */
	private canonicalizeList(element: CanonicalDomNode, ordered: boolean, start?: number): ProfileBlockNode {
		const listId = this.mintNodeId();
		const items: ProfileListItemNode[] = [];
		for (const child of element.childNodes) {
			if (this.budget.exhausted) break;
			if (!this.budget.tryConsumeNode()) {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
				break;
			}
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				this.report(
					'invalid-list-child',
					'block',
					element.tagName,
					`text "${this.quotedText(child.text ?? '')}" appeared directly inside <${element.tagName ?? '?'}> outside a list item and was dropped`
				);
				continue;
			}
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'block',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape inside a list`
				);
				continue;
			}
			if (child.tagName === 'li') {
				const itemId = this.mintNodeId();
				const children = hasListItemBlockDescendant(child.childNodes)
					? this.descendBlock(child.childNodes)
					: this.canonicalizeListItemInlineChildren(child.childNodes);
				const item = createListItemNode(itemId, children, child.location, child.checked);
				this.rememberAnchor(child, children);
				items.push(item);
				continue;
			}
			for (const node of this.handleUnknown(child, 'block')) {
				const block = asLegalBlock(node);
				if (block === undefined) continue;
				// The handler explicitly produced a block for a non-`<li>`
				// child; wrap it so nothing the handler returned is lost.
				const itemId = this.mintNodeId();
				items.push(createListItemNode(itemId, [block], child.location));
			}
		}
		return createListNode(listId, ordered, items, element.location, start);
	}

	/** Wrap a pure-inline list item into one paragraph, preserving inline order. */
	private canonicalizeListItemInlineChildren(
		nodes: readonly CanonicalDomNode[]
	): ProfileBlockNode[] {
		const inline = this.descendInline(nodes);
		if (inline.length === 0) return [];
		return [createParagraphNode(this.mintNodeId(), inline)];
	}

	// -- Tables ---------------------------------------------------------------

	/**
	 * Canonicalize one table. Rows keep their adapted cell counts — ragged
	 * rows are preserved (column consistency is validator work). The header
	 * row is the first row from a `<thead>` group, else the first row whose
	 * cells are all header cells; every other row becomes a body row.
	 * Non-row children route through the unknown-node handler; anything that
	 * produces nodes has no slot in the table shape and is reported as
	 * `unrepresentable-table-child`.
	 */
	private canonicalizeTable(element: CanonicalDomNode): ProfileBlockNode {
		const tableId = this.mintNodeId();
		const rows: AdaptedTableRow[] = [];
		for (const child of element.childNodes) {
			if (this.budget.exhausted) break;
			if (!this.budget.tryConsumeNode()) {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
				break;
			}
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				this.report(
					'invalid-table-row-child',
					'block',
					'table',
					`text "${this.quotedText(child.text ?? '')}" appeared directly inside a table outside a cell and was dropped`
				);
				continue;
			}
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'block',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape inside a table`
				);
				continue;
			}
			const tag = child.tagName;
			if (tag === 'tr') {
				rows.push(this.canonicalizeTableRow(child, false));
				continue;
			}
			if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
				const directCells: { cell: ProfileTableCell; header: boolean }[] = [];
				const flushDirectCells = (): void => {
					if (directCells.length > 0) {
						rows.push({ cells: [...directCells], inHead: tag === 'thead' });
						directCells.length = 0;
					}
				};
				for (const groupChild of child.childNodes) {
					if (this.budget.exhausted) break;
					if (!this.budget.tryConsumeNode()) {
						this.tripResource(
							'resource-node-count-exceeded',
							`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
						);
						break;
					}
					if (isNonContentKind(groupChild.kind)) continue;
					if (isTextKind(groupChild.kind)) {
						// Whitespace between a group's direct cells is insignificant in
						// table context and must not split the aggregated header row.
						if (collapseWhitespace(groupChild.text ?? '').trim() === '') continue;
						flushDirectCells();
						this.reportUnrepresentableTableChild(groupChild);
						continue;
					}
					if (groupChild.kind === 'element' && groupChild.tagName === 'tr') {
						flushDirectCells();
						rows.push(this.canonicalizeTableRow(groupChild, tag === 'thead'));
						continue;
					}
					if (groupChild.kind === 'element') {
						const groupTag = groupChild.tagName;
						if (groupTag === 'th' || groupTag === 'td') {
							this.canonicalizeTableCellInto(directCells, groupChild);
							continue;
						}
						const groupSemantics = this.readSemantics(groupChild);
						if (groupSemantics?.role === 'table-cell') {
							this.canonicalizeTableCellInto(directCells, groupChild);
							continue;
						}
						flushDirectCells();
						if (TABLE_SCAFFOLD_TAGS.has(groupTag ?? '')) continue;
					}
					flushDirectCells();
					this.reportUnrepresentableTableChild(groupChild);
				}
				flushDirectCells();
				continue;
			}
			if (TABLE_SCAFFOLD_TAGS.has(tag)) continue;
			this.reportUnrepresentableTableChild(child);
		}

		let headerRowIndex = rows.findIndex((row) => row.inHead);
		if (headerRowIndex < 0) {
			headerRowIndex = rows.findIndex(
				(row) => row.cells.length > 0 && row.cells.every((entry) => entry.header)
			);
		}
		const headerRow: ProfileTableRow =
			headerRowIndex >= 0 ? this.toProfileRow(rows[headerRowIndex] ?? { cells: [], inHead: false }) : [];
		const bodyRows: ProfileTableRow[] = [];
		for (const [index, row] of rows.entries()) {
			if (index !== headerRowIndex) bodyRows.push(this.toProfileRow(row));
		}
		return createTableNode(tableId, headerRow, bodyRows, element.location);
	}

	/** Report one table child that has no slot in the table node shape. */
	private reportUnrepresentableTableChild(child: CanonicalDomNode): void {
		if (isTextKind(child.kind)) {
			this.report(
				'invalid-table-row-child',
				'block',
				'table',
				`text "${this.quotedText(child.text ?? '')}" appeared directly inside a table outside a cell and was dropped`
			);
			return;
		}
		const produced = this.handleUnknown(child, 'block');
		if (produced.length > 0) {
			this.report(
				'unrepresentable-table-child',
				'block',
				child.tagName,
				`content of <${child.tagName ?? '?'}> inside a table has no slot in the table node shape and was dropped`
			);
		}
	}

	/** Canonicalize one `<tr>` into adapted cells. */
	private canonicalizeTableRow(element: CanonicalDomNode, inHead: boolean): AdaptedTableRow {
		const cells: { cell: ProfileTableCell; header: boolean }[] = [];
		for (const child of element.childNodes) {
			if (this.budget.exhausted) break;
			if (!this.budget.tryConsumeNode()) {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
				break;
			}
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				this.report(
					'invalid-table-row-child',
					'inline',
					'tr',
					`text "${this.quotedText(child.text ?? '')}" appeared directly inside a table row outside a cell and was dropped`
				);
				continue;
			}
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'inline',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape inside a table row`
				);
				continue;
			}
			this.canonicalizeTableCellInto(cells, child);
		}
		return { cells, inHead };
	}

	/** Canonicalize one cell-shaped child (`th`/`td` or `table-cell` role) into `cells`. */
	private canonicalizeTableCellInto(
		cells: { cell: ProfileTableCell; header: boolean }[],
		child: CanonicalDomNode
	): void {
		const semantics = this.readSemantics(child);
		if (semantics?.role === 'table-cell') {
			cells.push({
				cell: this.descendInline(child.childNodes, true, true),
				header: semantics.header
			});
			return;
		}
		const tag = child.tagName;
		if (tag === 'th' || tag === 'td') {
			cells.push({
				cell: this.descendInline(child.childNodes, true, true),
				header: tag === 'th'
			});
			return;
		}
		// Non-cell element: the handler may opt in; produced inline nodes
		// form one extra (non-header) cell so nothing is silently lost.
		const produced = this.handleUnknown(child, 'inline');
		const cellInline: ProfileInlineNode[] = [];
		for (const node of produced) {
			const inline = asLegalInline(node);
			if (inline !== undefined) cellInline.push(inline);
		}
		if (cellInline.length > 0) cells.push({ cell: cellInline, header: false });
	}

	/** Materialize one adapted row into a Profile row. */
	private toProfileRow(row: AdaptedTableRow): ProfileTableRow {
		return row.cells.map((entry) => entry.cell);
	}

	// -- Figures ---------------------------------------------------------------

	/**
	 * Canonicalize one figure. Non-`<figcaption>` children are canonicalized
	 * in block context (children first, then the caption, so ids stay
	 * deterministic regardless of caption position); multiple figcaptions
	 * merge into one caption.
	 */
	private canonicalizeFigure(element: CanonicalDomNode): ProfileBlockNode {
		const figureId = this.mintNodeId();
		const contentNodes: CanonicalDomNode[] = [];
		const captionNodes: CanonicalDomNode[] = [];
		for (const child of element.childNodes) {
			if (isNonContentKind(child.kind)) continue;
			if (child.kind === 'element' && child.tagName === 'figcaption') {
				captionNodes.push(child);
				continue;
			}
			contentNodes.push(child);
		}
		// Canonical figure rule: an image figure (content contains an `<img>`
		// and no `<p>`) canonicalizes to that image alone, matching the
		// figure rule — wrapper links to the full-size asset are
		// dropped. Other figure shapes keep their full content.
		const figureImageOnlyContent = selectFigureImageOnlyContent(contentNodes);
		const children = this.descendBlock(figureImageOnlyContent === undefined ? contentNodes : [figureImageOnlyContent]);
		const captionParts: ProfileInlineNode[] = [];
		for (const caption of captionNodes) {
			captionParts.push(...this.descendInline(caption.childNodes));
		}
		return createFigureNode(
			figureId,
			children,
			captionParts.length === 0 ? undefined : captionParts,
			element.location
		);
	}

	// -- Inline context -----------------------------------------------------

	/**
	 * Canonicalize a node list in inline context. Text collapses and merges; only a complete
	 * paragraph flow trims its edges, while nested inline wrappers preserve them; links and images come from restricted adapter
	 * semantics (href/src written verbatim — no URL resolution here);
	 * block-producing elements are illegal here and route through the handler
	 * or a typed issue; anything else routes to the unknown-node handler.
	 */
	canonicalizeInline(
		nodes: readonly CanonicalDomNode[],
		preserveWhitespace = false,
		preserveBlockBoundaries = false,
		trimEdges = true
	): ProfileInlineNode[] {
		const parts: ProfileInlineNode[] = [];
		let textRun: string[] = [];
		// Table-cell boundary spacing: adjacent p/div blocks in one
		// cell render separated by two spaces, so whitespace-only text between
		// them is dropped rather than kept as an extra run.
		let previousWasBoundaryElement = false;
		const flushTextRun = (atBoundaryEnd: boolean): void => {
			if (textRun.length === 0) return;
			const collapsed = preserveWhitespace
				? textRun.join('')
				: collapseWhitespace(textRun.join(''));
			textRun = [];
			if (collapsed === '') return;
			// Leading whitespace at paragraph start and trailing whitespace at
			// paragraph end are trimmed; interior whitespace-only runs collapse
			// to one preserved space between the surrounding nodes.
			const leading = parts.length === 0;
			const trailing = atBoundaryEnd;
			let value = collapsed;
			if (trimEdges && leading) value = value.replace(/^ /, '');
			if (trimEdges && trailing) value = value.replace(/ $/, '');
			if (value === '' ) return;
			parts.push(createTextNode(this.mintNodeId(), value));
		};

		for (const child of nodes) {
			if (this.budget.exhausted) break;
			if (!this.budget.tryConsumeNode()) {
				this.tripResource(
					'resource-node-count-exceeded',
					`content tree exceeded maximum node count ${this.resourceLimits.maxNodes}; remaining content was omitted`
				);
				break;
			}
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				const accepted = this.acceptText(child.text ?? '');
				const whitespaceOnlyBoundary =
					preserveBlockBoundaries &&
					accepted.length > 0 &&
					collapseWhitespace(accepted).trim() === '';
				if (accepted.length > 0 && (!whitespaceOnlyBoundary || !previousWasBoundaryElement)) {
					// A hard break already ends its own line; drop the leading space of
					// the whitespace run that follows it instead of stacking another.
					const last = parts[parts.length - 1];
					const afterBreak = preserveBlockBoundaries && last?.kind === 'break';
					textRun.push(afterBreak ? accepted.replace(/^ /, '') : accepted);
				}
				if (!whitespaceOnlyBoundary) previousWasBoundaryElement = false;
				if (this.budget.exhausted) break;
				continue;
			}
			flushTextRun(false);
			const isBoundaryElement =
				preserveBlockBoundaries &&
				child.kind === 'element' &&
				(child.tagName === 'p' || child.tagName === 'div');
			if (isBoundaryElement && previousWasBoundaryElement) {
				parts.push(createTextNode(this.mintNodeId(), '  '));
			}
			previousWasBoundaryElement = isBoundaryElement;
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'inline',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape in inline context`
				);
				continue;
			}
			const semantics = this.readSemantics(child);

			const firstPart = parts.length;
			try {
				// Restricted semantic roles: safe href/src/title/alt only.
				if (semantics?.role === 'link') {
					const linkId = this.mintNodeId();
					const children = this.descendInline(child.childNodes, preserveWhitespace, preserveBlockBoundaries, false);
					parts.push(Canonicalizer.attach(createLinkNode(linkId, semantics.href, children, semantics.title, child.location), this.domRef(child, 'link')));
					continue;
				}
				if (semantics?.role === 'image') {
					const imageId = this.mintNodeId();
					parts.push(Canonicalizer.attach(createImageNode(imageId, semantics.src, semantics.alt, semantics.title, child.location), this.domRef(child, 'image')));
					continue;
				}
				if (semantics?.role === 'code-inline') {
					parts.push(Canonicalizer.attach(createCodeInlineNode(this.mintNodeId(), this.acceptText(semantics.value), child.location), this.domRef(child, 'code-inline')));
					continue;
				}
				if (semantics?.role === 'math-inline') {
					parts.push(Canonicalizer.attach(createMathInlineNode(this.mintNodeId(), this.acceptText(semantics.value), child.location), this.domRef(child, 'math-inline')));
					continue;
				}
				if (semantics?.role === 'footnote-ref') {
					parts.push(Canonicalizer.attach(createFootnoteRefNode(this.mintNodeId(), semantics.reference, child.location), this.domRef(child, 'footnote-ref')));
					continue;
				}
				if (semantics?.role === 'subscript') {
					parts.push(Canonicalizer.attach(createSubscriptNode(this.mintNodeId(), this.descendInline(child.childNodes, preserveWhitespace, preserveBlockBoundaries, false), child.location), this.domRef(child, 'subscript')));
					continue;
				}
				if (semantics?.role === 'superscript') {
					parts.push(Canonicalizer.attach(createSuperscriptNode(this.mintNodeId(), this.descendInline(child.childNodes, preserveWhitespace, preserveBlockBoundaries, false), child.location), this.domRef(child, 'superscript')));
					continue;
				}
				// Tag fallback: a bare `<code>` element is an inline code span with
				// verbatim (never collapsed) text.
				if (child.tagName === 'code') {
					parts.push(createCodeInlineNode(this.mintNodeId(), this.boundedRawText(child), child.location));
					continue;
				}

				if (isBlockProducingElement(child, semantics)) {
					// Illegal block/inline nesting: handler first, typed issue otherwise.
					for (const node of this.handleUnknown(child, 'inline', {
						unhandledCode: 'illegal-block-in-inline-slot',
						unhandledMessage: `block element <${child.tagName}> is illegal in inline context and was not handled by the onUnknownNode callback`
					})) {
						const inline = asLegalInline(node);
						if (inline !== undefined) parts.push(inline);
					}
					continue;
				}
				for (const node of this.handleUnknown(child, 'inline')) {
					const inline = asLegalInline(node);
					if (inline !== undefined) parts.push(inline);
				}
			} finally { this.rememberAnchor(child, parts.slice(firstPart)); }
		}
		flushTextRun(true);

		const merged = mergeAdjacentText(parts, new Set(this.anchorTargets.values()));
		return merged.flatMap<ProfileInlineNode>((part, index) => {
			if (part.kind !== 'text') return [part];
			let value = preserveWhitespace ? part.value : collapseWhitespace(part.value);
			if (trimEdges && index === 0) value = value.replace(/^ +/, '');
			if (trimEdges && index === merged.length - 1) value = value.replace(/ +$/, '');
			return value === '' ? [] : [value === part.value ? part : Object.freeze({ ...part, value })];
		});
	}

	// -- Unknown nodes ------------------------------------------------------

	/**
	 * Route one unknown element through the explicit handler, filtered by
	 * slot legality. Without a handler — or when it returns `undefined` or an
	 * illegal kind — a typed issue is recorded and nothing is emitted.
	 */
	private handleUnknown(
		element: CanonicalDomNode,
		slot: ProfileSlot,
		unhandled?: { readonly unhandledCode: CanonicalizationIssueCode; readonly unhandledMessage: string }
	): readonly ProfileNode[] {
		const tagName = element.tagName ?? '';
		const unhandledCode = unhandled?.unhandledCode ?? 'unknown-node-unhandled';
		const unhandledMessage = unhandled?.unhandledMessage ??
			`onUnknownNode callback did not handle element <${tagName}> in ${slot} context`;
		const describe = (code: CanonicalizationIssueCode, message: string): void => {
			this.report(code, slot, tagName, message);
		};

		if (this.handler === undefined) {
			describe(
				unhandledCode === 'unknown-node-unhandled'
					? 'unknown-node-without-handler'
					: unhandledCode,
				unhandledMessage
			);
			return [];
		}

		const produced = this.handler({
			node: element,
			slot,
			mintNodeId: (): NodeId => this.mintNodeId(),
			canonicalizeInline: (childNodes: readonly CanonicalDomNode[]): readonly ProfileInlineNode[] =>
				this.descendInline(childNodes, false, false, slot !== 'inline'),
			canonicalizeBlock: (childNodes: readonly CanonicalDomNode[]): readonly ProfileBlockNode[] =>
				this.descendBlock(childNodes)
		});

		if (produced === undefined) {
			describe(unhandledCode, unhandledMessage);
			return [];
		}

		const nodes = Array.isArray(produced) ? produced : [produced];
		const legal: ProfileNode[] = [];
		// RFC-3302 Story C: every node the handler actually contributed is a
		// reconstruction — record the invocation and attach its stable ref.
		const handlerRef = this.handlerRef(tagName, slot);
		for (const node of nodes) {
			const narrowed = slot === 'inline' ? asLegalInline(node) : asLegalBlock(node);
			if (narrowed === undefined) {
				describe(
					'handler-illegal-node-kind',
					`onUnknownNode callback returned illegal '${node.kind}' node for element <${tagName}> in ${slot} context`
				);
				continue;
			}
			legal.push(Canonicalizer.attach(narrowed, handlerRef));
		}
		this.rememberAnchor(element, legal);
		return legal;
	}

	/**
	 * Finalize the issue channel: when the issue-count cap suppressed
	 * issues, append exactly one bounded `resource-issue-count-exceeded`
	 * aggregate (so the total stays maxIssues + 1), then freeze. Called once
	 * at the end of the run.
	 */
	finalizeIssues(): readonly CanonicalizationIssue[] {
		if (this.droppedIssueCount > 0 && this.issues.length < this.resourceLimits.maxIssues + 1) {
			this.issues.push(
				Object.freeze({
					code: 'resource-issue-count-exceeded',
					slot: 'block',
					tagName: undefined,
					message: clipForMessage(
						`${this.droppedIssueCount} further issue(s) were suppressed after reaching the issue limit of ${this.resourceLimits.maxIssues}`,
						this.resourceLimits.maxIssueMessageLength
					)
				})
			);
		}
		return Object.freeze(this.issues);
	}

	frozenIssues(): readonly CanonicalizationIssue[] {
		return Object.freeze(this.issues);
	}
}

/**
 * Unwrap a figure only when its non-caption content is exactly one image
 * inside layout/lightbox wrappers. Mixed text, semantic nodes and galleries
 * must pass through normal canonicalization without discarding siblings.
 */
function selectFigureImageOnlyContent(contentNodes: readonly CanonicalDomNode[]): CanonicalDomNode | undefined {
	let image: CanonicalDomNode | undefined;
	const stack: CanonicalDomNode[] = [...contentNodes];
	while (stack.length > 0) {
		const node = stack.pop();
		if (node === undefined || isNonContentKind(node.kind)) continue;
		if (isTextKind(node.kind)) {
			if ((node.text ?? '').trim()) return undefined;
			continue;
		}
		if (node.kind !== 'element') return undefined;
		if (node.tagName === 'img') {
			if (image !== undefined) return undefined;
			image = node;
			continue;
		}
		if (!['a', 'div', 'span', 'picture'].includes(node.tagName ?? '') ||
			(node.semantics !== undefined && node.semantics.role !== 'link')) return undefined;
		stack.push(...node.childNodes);
	}
	return image;
}

/**
 * Merge runs of adjacent text nodes by concatenating their values. Called on
 * finished inline part lists so two neighboring text sources (e.g. a raw
 * text run followed by a handler-produced text node) cannot stay separate.
 */
function mergeAdjacentText(parts: readonly ProfileInlineNode[], targets: ReadonlySet<NodeId>): ProfileInlineNode[] {
	const merged: ProfileInlineNode[] = [];
	for (const part of parts) {
		const last = merged[merged.length - 1];
		if (part.kind === 'text' && last !== undefined && last.kind === 'text' && !targets.has(part.id)) {
			merged[merged.length - 1] = createTextNode(last.id, last.value + part.value, last.location);
			continue;
		}
		merged.push(part);
	}
	return merged;
}

/**
 * Canonicalize one host tree into a document Profile tree (Story B: text,
 * paragraphs, headings, blockquotes, nested lists, tables, figures, links
 * and images). The root is adapted via `adapter.adapt`, walked in explicit
 * block/inline context, validated with `validateProfileNode` immediately
 * after output, and returned — issues included — as one frozen
 * {@link CanonicalizationResult}. Nothing is silently repaired or dropped:
 * every non-representable decision appears in `issues` or `validation`.
 */
export function canonicalizeProfile<THostNode>(
	root: THostNode,
	adapter: DomCanonicalizerAdapter<THostNode>,
	options: CanonicalizerOptions = {}
): CanonicalizationResult {
	const canonicalizer = new Canonicalizer(
		options.onUnknownNode,
		options.limits,
		options.provenance,
		options.nodeIdSequence
	);
	const adaptedRoot = adapter.adapt(root);
	const documentRoot = canonicalizer.resolveInternalLinks(canonicalizer.canonicalizeRoot(adaptedRoot));
	// The content tree is already bounded by the run's own resource budget
	// (depth ≤ maxDepth, nodes ≤ maxNodes plus the fixed degradation
	// summary), so the validator runs with matching gates instead of its
	// own defaults.
	const validationIssues = validateProfileNode(documentRoot, {
		maxDepth: canonicalizer.limits().maxDepth,
		maxNodes: canonicalizer.limits().maxNodes + 4
	});
	// RFC-3203 Story B backstop: no DOM attribute (class/style/data-*/on*) may
	// ever appear as a key in the finished Profile, whatever produced it.
	for (const leaked of findLeakedDomAttributeKeys(documentRoot)) {
		canonicalizer.report(
			'leaked-dom-attribute',
			'block',
			undefined,
			`a DOM attribute-shaped key leaked into the Profile at '${leaked}'`
		);
	}
	// RFC-3302 Story C: populate the profile's provenance registry (full
	// mode) and always expose the minimal explainability summary.
	const provenanceEntries = canonicalizer.provenanceEntries();
	const profile = createDocumentProfile(
		options.metadata ?? { claims: [] },
		documentRoot,
		provenanceEntries,
		options.footnotes
	);
	return Object.freeze({
		root: documentRoot,
		profile,
		issues: canonicalizer.finalizeIssues(),
		provenance: provenanceEntries,
		provenanceSummary: canonicalizer.provenanceSummaryValue(),
		validation: Object.freeze({
			ok: validationIssues.length === 0,
			issues: validationIssues
		}),
		exceededLimits: canonicalizer.exceededLimits(),
		limits: canonicalizer.limits()
	});
}
