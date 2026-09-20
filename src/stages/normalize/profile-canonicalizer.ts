/**
 * RFC-3202 Story A — DOM-to-Profile canonicalizer visitor (text + paragraph).
 *
 * Converts an already-filtered DOM tree — read exclusively through the
 * {@link DomCanonicalizerAdapter} port — into a `document` ProfileNode tree
 * plus an empty `DocumentProfile`, and immediately validates the output with
 * `validateProfileNode`. Failures are returned explicitly, never silently
 * repaired.
 *
 * Story A scope (only `text` and `paragraph` are produced):
 * - Block context (`document` root and every block slot): `<p>` elements
 *   become `paragraph` nodes; runs of top-level text are aggregated into one
 *   `paragraph` per run. Only block-legal nodes are emitted.
 * - Inline context (paragraph children): only text nodes (and explicit
 *   callback results) are emitted.
 * - Adjacent text runs merge; whitespace-only text and empty paragraphs are
 *   dropped; HTML whitespace in ordinary text collapses to a single space
 *   and is trimmed at paragraph boundaries.
 * - Unknown elements MUST be handled by an explicit `onUnknownNode`
 *   callback; there is no built-in raw-HTML or sanitizer fallback. Returning
 *   `undefined` from the callback, or omitting the callback entirely while
 *   unknown nodes exist, produces a typed issue — content is never silently
 *   lifted or dropped.
 * - Illegal block/inline nesting (a block-producing element such as `<p>`
 *   in an inline slot) is likewise routed to the callback first and reported
 *   as a typed issue when unhandled.
 *
 * Identity and immutability:
 * - `NodeId`s are minted locally per `canonicalizeProfile` call, starting at
 *   `n1` and increasing in generation order. DOM ids are never reused.
 * - All output (nodes, issue lists, result object, profile) is frozen.
 *
 * Module constraints:
 * - Depends only on `src/profile` (DOM-free domain model) and the local
 *   adapter contract. No linkedom/jsdom imports, no rules, source adapters,
 *   exporters, URL resolution or network access.
 * - No host globals; no module-level mutable state — one `Canonicalizer`
 *   instance per run, so concurrent runs cannot interfere.
 */

import {
	createDocumentNode,
	createNodeId,
	createParagraphNode,
	createTextNode,
	type NodeId,
	type ProfileBlockNode,
	type ProfileDocumentNode,
	type ProfileInlineNode,
	type ProfileNode
} from '../../profile/nodes';
import {
	validateProfileNode,
	type ProfileValidationIssue
} from '../../profile/validation/validator';
import { createDocumentProfile, type FrozenDocumentProfile } from '../../profile/document';
import type { CanonicalDomNode, DomCanonicalizerAdapter } from './dom-adapter';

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
	/** A block-producing element appeared in an inline slot and was not handled. */
	| 'illegal-block-in-inline-slot'
	/** The handler returned a node kind that is illegal in the requested slot. */
	| 'handler-illegal-node-kind'
	/** The adapter produced a structurally invalid port node. */
	| 'invalid-adapter-node';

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
 * adapted node, the slot it must produce legal nodes for, a local
 * `NodeId` mint (ids continue the caller's `n1…` sequence), and the
 * visitor's own recursive walkers so Story B/C handlers can build subtrees
 * without re-implementing inline/block rules. Callbacks never receive raw
 * DOM attributes — only the port shape.
 */
export interface UnknownNodeContext {
	readonly node: CanonicalDomNode;
	readonly slot: ProfileSlot;
	/** Mint the next `NodeId` from this canonicalizer run's sequence. */
	readonly mintNodeId: () => NodeId;
	/** Canonicalize a node list into inline-legal nodes (Story A: text runs only). */
	readonly canonicalizeInline: (nodes: readonly CanonicalDomNode[]) => readonly ProfileInlineNode[];
	/** Canonicalize a node list into block-legal nodes (Story A: paragraphs only). */
	readonly canonicalizeBlock: (nodes: readonly CanonicalDomNode[]) => readonly ProfileBlockNode[];
}

/**
 * Explicit handler for elements Story A does not know. May return one node,
 * several nodes, or `undefined` (= "not handled", which becomes a typed
 * issue). Returned nodes must be legal for `context.slot`; illegal kinds are
 * reported, not repaired.
 */
export type UnknownNodeHandler = (
	context: UnknownNodeContext
) => ProfileNode | readonly ProfileNode[] | undefined;

/** Options for one canonicalizer run. */
export interface CanonicalizerOptions {
	/** Required before any unknown element can be consumed. */
	readonly onUnknownNode?: UnknownNodeHandler;
}

/** Frozen result of one `canonicalizeProfile` run. */
export interface CanonicalizationResult {
	/** The `document` root node (frozen). Always present, even with issues. */
	readonly root: ProfileDocumentNode;
	/** Full (currently metadata-less) frozen document profile wrapping `root`. */
	readonly profile: FrozenDocumentProfile;
	/** Canonicalization issues; empty when every decision was representable. */
	readonly issues: readonly CanonicalizationIssue[];
	/** Result of `validateProfileNode(root)` run immediately after output. */
	readonly validation: {
		readonly ok: boolean;
		readonly issues: readonly ProfileValidationIssue[];
	};
}

const INLINE_KINDS: ReadonlySet<string> = new Set([
	'text',
	'emphasis',
	'strong',
	'delete',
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
	'callout',
	'thematicBreak',
	'unknownBlock'
]);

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

/** Per-run visitor. One instance per `canonicalizeProfile` call. */
class Canonicalizer {
	private readonly issues: CanonicalizationIssue[] = [];
	private nextId = 0;
	private readonly handler: UnknownNodeHandler | undefined;

	constructor(handler: UnknownNodeHandler | undefined) {
		this.handler = handler;
	}

	/** Mint the next `NodeId` (`n1`, `n2`, …) in generation order. */
	mintNodeId(): NodeId {
		this.nextId += 1;
		const minted = createNodeId(`n${this.nextId}`);
		// Unreachable: the counter only produces canonical positive integers.
		if (!minted.ok) {
			throw new Error(`canonicalizer failed to mint node id n${this.nextId}`);
		}
		return minted.id;
	}

	private report(
		code: CanonicalizationIssueCode,
		slot: ProfileSlot,
		tagName: string | undefined,
		message: string
	): void {
		this.issues.push(
			Object.freeze({ code, slot, tagName, message })
		);
	}

	/** Build the `document` root for an adapted host tree. */
	canonicalizeRoot(root: CanonicalDomNode): ProfileDocumentNode {
		const rootId = this.mintNodeId();
		const children = this.canonicalizeBlock(root.childNodes);
		return createDocumentNode(rootId, children, root.location);
	}

	// -- Block context ------------------------------------------------------

	/**
	 * Canonicalize a node list in block context. `<p>` yields a paragraph;
	 * runs of top-level text aggregate into one paragraph per run; anything
	 * else routes to the unknown-node handler.
	 */
	canonicalizeBlock(nodes: readonly CanonicalDomNode[]): ProfileBlockNode[] {
		const blocks: ProfileBlockNode[] = [];
		let textRun: string[] = [];
		const flushTextRun = (): void => {
			if (textRun.length === 0) return;
			const collapsed = collapseWhitespace(textRun.join('')).trim();
			textRun = [];
			if (collapsed === '') return;
			blocks.push(
				createParagraphNode(this.mintNodeId(), [
					createTextNode(this.mintNodeId(), collapsed)
				])
			);
		};

		for (const child of nodes) {
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				textRun.push(child.text ?? '');
				continue;
			}
			flushTextRun();
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'block',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape in block context`
				);
				continue;
			}
			if (child.tagName === 'p') {
				const paragraph = this.canonicalizeParagraph(child);
				if (paragraph !== undefined) blocks.push(paragraph);
				continue;
			}
			for (const node of this.handleUnknown(child, 'block')) {
				const block = asLegalBlock(node);
				if (block !== undefined) blocks.push(block);
			}
		}
		flushTextRun();
		return blocks;
	}

	/** Canonicalize one `<p>` element; `undefined` when it canonicalizes to empty. */
	private canonicalizeParagraph(element: CanonicalDomNode): ProfileBlockNode | undefined {
		const inline = this.canonicalizeInline(element.childNodes);
		if (inline.length === 0) return undefined;
		const paragraphId = this.mintNodeId();
		return createParagraphNode(paragraphId, inline, element.location);
	}

	// -- Inline context -----------------------------------------------------

	/**
	 * Canonicalize a node list in inline context. Text collapses, merges and
	 * trims at the boundaries; block-producing elements (`<p>` in Story A)
	 * are illegal here and route through the handler or a typed issue;
	 * anything else routes to the unknown-node handler.
	 */
	canonicalizeInline(nodes: readonly CanonicalDomNode[]): ProfileInlineNode[] {
		const parts: ProfileInlineNode[] = [];
		let textRun: string[] = [];
		const flushTextRun = (atBoundaryEnd: boolean): void => {
			if (textRun.length === 0) return;
			const collapsed = collapseWhitespace(textRun.join(''));
			textRun = [];
			if (collapsed === '') return;
			// Leading whitespace at paragraph start and trailing whitespace at
			// paragraph end are trimmed; interior whitespace-only runs collapse
			// to one preserved space between the surrounding nodes.
			const leading = parts.length === 0;
			const trailing = atBoundaryEnd;
			let value = collapsed;
			if (leading) value = value.replace(/^ /, '');
			if (trailing) value = value.replace(/ $/, '');
			if (value === '' ) return;
			parts.push(createTextNode(this.mintNodeId(), value));
		};

		for (const child of nodes) {
			if (isNonContentKind(child.kind)) continue;
			if (isTextKind(child.kind)) {
				textRun.push(child.text ?? '');
				continue;
			}
			flushTextRun(false);
			if (child.kind !== 'element' || typeof child.tagName !== 'string') {
				this.report(
					'invalid-adapter-node',
					'inline',
					child.tagName,
					`adapter produced a ${child.kind} node with no usable element shape in inline context`
				);
				continue;
			}
			if (child.tagName === 'p') {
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
		}
		flushTextRun(true);

		return mergeAdjacentText(parts);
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
				this.canonicalizeInline(childNodes),
			canonicalizeBlock: (childNodes: readonly CanonicalDomNode[]): readonly ProfileBlockNode[] =>
				this.canonicalizeBlock(childNodes)
		});

		if (produced === undefined) {
			describe(unhandledCode, unhandledMessage);
			return [];
		}

		const nodes = Array.isArray(produced) ? produced : [produced];
		const legal: ProfileNode[] = [];
		for (const node of nodes) {
			const narrowed = slot === 'inline' ? asLegalInline(node) : asLegalBlock(node);
			if (narrowed === undefined) {
				describe(
					'handler-illegal-node-kind',
					`onUnknownNode callback returned illegal '${node.kind}' node for element <${tagName}> in ${slot} context`
				);
				continue;
			}
			legal.push(narrowed);
		}
		return legal;
	}

	frozenIssues(): readonly CanonicalizationIssue[] {
		return Object.freeze(this.issues);
	}
}

/**
 * Merge runs of adjacent text nodes by concatenating their values. Called on
 * finished inline part lists so two neighboring text sources (e.g. a raw
 * text run followed by a handler-produced text node) cannot stay separate.
 */
function mergeAdjacentText(parts: readonly ProfileInlineNode[]): ProfileInlineNode[] {
	const merged: ProfileInlineNode[] = [];
	for (const part of parts) {
		const last = merged[merged.length - 1];
		if (part.kind === 'text' && last !== undefined && last.kind === 'text') {
			merged[merged.length - 1] = createTextNode(last.id, last.value + part.value, last.location);
			continue;
		}
		merged.push(part);
	}
	return merged;
}

/**
 * Canonicalize one host tree into a document Profile tree (Story A: text and
 * paragraphs). The root is adapted via `adapter.adapt`, walked in explicit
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
	const canonicalizer = new Canonicalizer(options.onUnknownNode);
	const adaptedRoot = adapter.adapt(root);
	const documentRoot = canonicalizer.canonicalizeRoot(adaptedRoot);
	const validationIssues = validateProfileNode(documentRoot);
	const profile = createDocumentProfile({ claims: [] }, documentRoot);
	return Object.freeze({
		root: documentRoot,
		profile,
		issues: canonicalizer.frozenIssues(),
		validation: Object.freeze({
			ok: validationIssues.length === 0,
			issues: validationIssues
		})
	});
}
