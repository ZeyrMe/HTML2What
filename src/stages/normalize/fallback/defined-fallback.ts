/**
 * RFC-3203 Story A — defined fallback for unknown block/inline structures.
 *
 * This module implements the `onUnknownNode` handler contract of the Profile
 * canonicalizer (`../profile-canonicalizer.ts`) as a *defined fallback*:
 * readable content is preserved by promotion, everything that cannot be
 * expressed safely is dropped with a stable typed diagnostic — never
 * silently, and never as raw HTML (there is no raw-HTML escape hatch).
 *
 * Fallback rules (RFC-3203 decision summary):
 * - **Dangerous elements** (`script`, `style`, `template`) are dropped
 *   entirely with `fallback-dropped-dangerous-element`. Their subtree is
 *   never promoted.
 * - **Dangerous URLs** (defensive depth: `javascript:`, `data:`, `blob:`,
 *   `vbscript:`, `file:` schemes on adapter-provided `link`/`image`
 *   semantics) drop the whole element with `fallback-dropped-dangerous-url`.
 * - **Invisible control content** — an unknown element whose subtree carries
 *   only invisible/control characters and no element children — is dropped
 *   with `fallback-dropped-invisible-content`.
 * - **Unknown inline** elements promote their safe child content in inline
 *   context (including block elements that landed in an inline slot).
 * - **Unknown block** elements either lift their canonicalized block
 *   children (when the element contains block-producing children) or form
 *   one `unknownBlock` degradation node (reason `unsupported-element`)
 *   preserving the canonicalized subtree.
 * - An unknown element that yields **no safe content at all** is dropped
 *   with `fallback-dropped-no-safe-content`.
 *
 * Every drop produces one frozen {@link DefinedFallbackIssue} with a stable
 * machine-readable code; promotions produce no issue (nothing was lost).
 *
 * Module constraints (mirroring the canonicalizer):
 * - DOM-free: consumes only the {@link CanonicalDomNode} port shape and the
 *   canonicalizer's own recursive walkers; no linkedom/JSDOM imports, no
 *   host globals, no DOM `lib` types.
 * - No raw attribute access is possible here by construction: the port
 *   exposes only tag names, text, restricted semantic roles and child
 *   snapshots, so event handlers and `style` cannot penetrate.
 * - Resource limits for depth/node count are enforced by the canonicalizer
 *   itself (RFC-3203 Story C); this handler's own subtree scans are
 *   cycle-safe and bounded so hostile pseudo-objects cannot loop forever,
 *   and its diagnostic channel is capped via the same limit set.
 */

import {
	createUnknownBlockNode,
	type NodeId,
	type ProfileBlockNode,
	type ProfileInlineNode,
	type ProfileNode
} from '../../../profile/nodes';
import {
	isBlockProducingElement,
	type ProfileSlot,
	type UnknownNodeContext,
	type UnknownNodeHandler
} from '../profile-canonicalizer';
import {
	isProfileAcceptableUrl,
	type ProfileUrlField
} from '../../../profile/security';
import {
	clipForMessage,
	resolveCanonicalLimits,
	type CanonicalResourceLimits,
	type ResolvedCanonicalLimits
} from '../canonical-limits';
import type { CanonicalDomNode } from '../dom-adapter';

/**
 * Stable machine-readable issue codes for the defined fallback. Codes are
 * part of the public contract (exporters and tests rely on them).
 */
export type DefinedFallbackIssueCode =
	/** A `script`/`style`/`template` element was dropped for safety. */
	| 'fallback-dropped-dangerous-element'
	/** An element carrying a dangerous-URL semantic field was dropped. */
	| 'fallback-dropped-dangerous-url'
	/** An element with only invisible/control content was dropped. */
	| 'fallback-dropped-invisible-content'
	/** An unknown element promoted no safe content and was dropped. */
	| 'fallback-dropped-no-safe-content';

/** One frozen defined-fallback issue with a stable code and message. */
export interface DefinedFallbackIssue {
	readonly code: DefinedFallbackIssueCode;
	/** Slot the fallback was asked to produce legal nodes for. */
	readonly slot: ProfileSlot;
	/** Lowercased tag name of the dropped element. */
	readonly tagName: string;
	readonly message: string;
}

/** Elements whose subtree is never promoted (RFC-3203 closed set). */
const DANGEROUS_ELEMENTS: ReadonlySet<string> = new Set(['script', 'style', 'template']);

/**
 * Invisible / control characters that carry no readable content. Everything
 * an unknown element's text may consist of without being promotable.
 */
const INVISIBLE_CONTROL = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060\uFEFF]/g;

/** Block-producing output kinds used to decide lift vs. `unknownBlock`. */
const STRUCTURAL_BLOCK_KINDS: ReadonlySet<string> = new Set([
	'heading',
	'blockquote',
	'list',
	'table',
	'figure',
	'codeBlock',
	'mathBlock',
	'callout'
]);

/**
 * The defined fallback handler: a callable {@link UnknownNodeHandler}
 * bound to its per-run diagnostic accumulator.
 */
export interface DefinedFallbackHandler {
	/** Pass this as the canonicalizer's `onUnknownNode` option. */
	readonly handle: UnknownNodeHandler;
	/** Frozen snapshot of the issues recorded so far. */
	readonly issues: readonly DefinedFallbackIssue[];
	/** RFC-3203 Story C: issues suppressed after the issue-count cap. */
	readonly droppedIssueCount: number;
	/** RFC-3203 Story C: the resolved, auditable limit set of this run. */
	readonly limits: ResolvedCanonicalLimits;
}

/** Options for one defined-fallback run (RFC-3203 Story C). */
export interface DefinedFallbackOptions {
	/** Resource limits; defaults when omitted. Share the canonicalizer's
	 * set so both channels respect the same budget policy. */
	readonly limits?: CanonicalResourceLimits;
}
/** Extract the URL-carrying field of `link`/`image` semantics, if any. */
function semanticUrl(
	node: CanonicalDomNode
): { url: string; field: ProfileUrlField } | undefined {
	const semantics = node.semantics;
	if (semantics === undefined) return undefined;
	if (semantics.role === 'link') return { url: semantics.href, field: 'href' };
	if (semantics.role === 'image') return { url: semantics.src, field: 'src' };
	return undefined;
}


/**
 * Per-scan visit cap for the fallback's own bounded subtree scans. The
 * fallback handler can be invoked up to `maxNodes` times per run; without
 * a per-scan cap each scan could itself visit `maxNodes` nodes, making
 * worst-case work quadratic. Scans that hit this cap fail open (content is
 * treated as present/visible), so capping never drops promotable content.
 */
const MAX_FALLBACK_SCAN_NODES = 10_000;

/**
 * Does this subtree contain any element child anywhere? Bounded and
 * cycle-safe: when the node/depth caps stop the scan early the answer
 * fails open (assume content exists) so nothing promotable is dropped.
 */
function hasElementChild(node: CanonicalDomNode, limits: ResolvedCanonicalLimits): boolean {
	const stack: { node: CanonicalDomNode; depth: number }[] = [{ node, depth: 0 }];
	let visited = 0;
	const visitCap = Math.min(limits.maxNodes, MAX_FALLBACK_SCAN_NODES);
	while (stack.length > 0) {
		const entry = stack.pop();
		if (entry === undefined) break;
		if (entry.depth > limits.maxDepth || visited >= visitCap) {
			return true; // bounded: fail open toward preserving content
		}
		visited += 1;
		for (const child of entry.node.childNodes) {
			if (child.kind === 'element') return true;
			stack.push({ node: child, depth: entry.depth + 1 });
		}
	}
	return false;
}

/**
 * Verbatim subtree text with invisible/control characters stripped.
 * Bounded and cycle-safe; `bounded` is false when a cap stopped the scan,
 * in which case callers must treat the subtree as potentially visible
 * (fail open) instead of dropping it as invisible.
 */
function visibleText(
	node: CanonicalDomNode,
	limits: ResolvedCanonicalLimits
): { text: string; bounded: boolean } {
	const stack: { node: CanonicalDomNode; depth: number }[] = [{ node, depth: 0 }];
	let visited = 0;
	let text = '';
	let bounded = true;
	const visitCap = Math.min(limits.maxNodes, MAX_FALLBACK_SCAN_NODES);
	while (stack.length > 0) {
		const entry = stack.pop();
		if (entry === undefined) break;
		if (entry.depth > limits.maxDepth || visited >= visitCap) {
			bounded = false;
			break;
		}
		visited += 1;
		const current = entry.node;
		if (current.kind === 'text' || current.kind === 'cdata-section') {
			text += (current.text ?? '').replace(INVISIBLE_CONTROL, '');
			if (text.length > limits.maxTextLength) {
				bounded = false;
			break;
			}
			continue;
		}
		if (current.kind !== 'element' && current.kind !== 'document' && current.kind !== 'document-fragment') {
			continue;
		}
		const children = current.childNodes;
		for (let index = children.length - 1; index >= 0; index -= 1) {
			const child = children[index];
			if (child !== undefined) {
				stack.push({ node: child, depth: entry.depth + 1 });
			}
		}
	}
	return { text, bounded };
}

/**
 * Create the defined fallback handler (RFC-3203 Story A).
 *
 * The returned handler is stateful per run: it accumulates one frozen issue
 * per dropped element, exposed as `issues`. Create one handler per
 * `canonicalizeProfile` call; concurrent runs must not share an instance.
 */
export function createDefinedFallback(
	options: DefinedFallbackOptions = {}
): DefinedFallbackHandler {
	const issues: DefinedFallbackIssue[] = [];
	const limits = resolveCanonicalLimits(options.limits);
	let droppedIssueCount = 0;

	const report = (
		code: DefinedFallbackIssueCode,
		slot: ProfileSlot,
		tagName: string,
		message: string
	): void => {
		if (issues.length >= limits.maxIssues) {
			droppedIssueCount += 1;
			return;
		}
		issues.push(
			Object.freeze({
				code,
				slot,
				tagName: clipForMessage(tagName, limits.maxIssueMessageLength),
				message: clipForMessage(message, limits.maxIssueMessageLength)
			})
		);
	};

	const handler = (context: UnknownNodeContext): ProfileNode | readonly ProfileNode[] | undefined => {
		const node = context.node;
		const tagName = node.tagName ?? '';
		const slot = context.slot;

		// 1. Dangerous elements: never promote their subtree.
		if (DANGEROUS_ELEMENTS.has(tagName)) {
			report(
				'fallback-dropped-dangerous-element',
				slot,
				tagName,
				`element <${tagName}> is a closed-set dangerous element and was dropped with its subtree`
			);
			return [];
		}

		// 2. Dangerous URL semantics (defensive depth; normally consumed by
		// the canonicalizer before the fallback runs).
		const urlField = semanticUrl(node);
		if (urlField !== undefined && !isProfileAcceptableUrl(urlField.url, urlField.field)) {
			report(
				'fallback-dropped-dangerous-url',
				slot,
				tagName,
				`element <${tagName}> carried a URL with a rejected scheme and was dropped`
			);
			return [];
		}

		// 3. Invisible control content: nothing readable to preserve. When the
		// bounded scan could not finish, fail open (treat as visible).
		const visible = visibleText(node, limits);
		if (visible.bounded && !hasElementChild(node, limits) && visible.text.trim() === '') {
			report(
				'fallback-dropped-invisible-content',
				slot,
				tagName,
				`element <${tagName}> contained only invisible control content and was dropped`
			);
			return [];
		}

		if (slot === 'inline') {
			// 4. Unknown inline: promote safe child content in inline context.
			// This also covers block elements routed here from inline slots —
			// their readable inline content survives, their block structure
			// legitimately degrades.
			const promoted: readonly ProfileInlineNode[] = context.canonicalizeInline(node.childNodes);
			if (promoted.length === 0) {
				report(
					'fallback-dropped-no-safe-content',
					slot,
					tagName,
					`unknown inline element <${tagName}> promoted no safe content and was dropped`
				);
			}
			return promoted;
		}

		// 5. Unknown block: lift block-producing children when present,
		// otherwise form one `unknownBlock` degradation preserving the
		// canonicalized subtree.
		const children: readonly ProfileBlockNode[] = context.canonicalizeBlock(node.childNodes);
		const hasBlockProducingChild = node.childNodes.some(
			(child) => child.kind === 'element' && isBlockProducingElement(child, child.semantics)
		);
		if (hasBlockProducingChild || children.some((child) => STRUCTURAL_BLOCK_KINDS.has(child.kind))) {
			if (children.length === 0) {
				report(
					'fallback-dropped-no-safe-content',
					slot,
					tagName,
					`unknown block element <${tagName}> promoted no safe content and was dropped`
				);
			}
			return children;
		}
		const id: NodeId = context.mintNodeId();
		if (children.length === 0) {
			report(
				'fallback-dropped-no-safe-content',
				slot,
				tagName,
				`unknown block element <${tagName}> promoted no safe content and was dropped`
			);
			return [];
		}
		return createUnknownBlockNode(id, 'unsupported-element', children, node.location);
	};

	return Object.freeze({
		handle: handler,
		get issues(): readonly DefinedFallbackIssue[] {
			return Object.freeze([...issues]);
		},
		get droppedIssueCount(): number {
			return droppedIssueCount;
		},
		limits
	});
}
