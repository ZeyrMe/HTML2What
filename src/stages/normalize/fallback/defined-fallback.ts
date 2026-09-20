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
 * - Resource limits (depth/node count) are RFC-3203 Story C work; this
 *   handler adds none of its own.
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

/** URL schemes that may never penetrate the Profile (defensive depth). */
const DANGEROUS_URL_SCHEMES: ReadonlySet<string> = new Set([
	'javascript',
	'data',
	'blob',
	'vbscript',
	'file'
]);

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
}

/** Extract the URL-carrying field of `link`/`image` semantics, if any. */
function semanticUrl(node: CanonicalDomNode): string | undefined {
	const semantics = node.semantics;
	if (semantics === undefined) return undefined;
	if (semantics.role === 'link') return semantics.href;
	if (semantics.role === 'image') return semantics.src;
	return undefined;
}

/**
 * Defensive scheme check on an adapter-provided URL. Relative references,
 * anchors and the ordinary web schemes are safe; the listed dangerous
 * schemes are rejected outright. (RFC-3203 Story B centralizes this policy
 * in `src/profile/security/`; this local mirror exists so the fallback
 * itself can never be the penetration path.)
 */
function isDangerousUrlLoose(url: string): boolean {
	const trimmed = url.trim().toLowerCase();
	const colon = trimmed.indexOf(':');
	if (colon <= 0) return false; // relative, anchor, or scheme-less
	const scheme = trimmed.slice(0, colon);
	if (DANGEROUS_URL_SCHEMES.has(scheme)) return true;
	// A leading scheme-like token that is not a known-safe scheme (e.g.
	// `vbscript:`, exotic `x javascript:` forms) is rejected.
	return !(scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'tel' || scheme === 'ftp');
}

/** Does this subtree contain any element child anywhere? */
function hasElementChild(node: CanonicalDomNode): boolean {
	for (const child of node.childNodes) {
		if (child.kind === 'element') return true;
		if (hasElementChild(child)) return true;
	}
	return false;
}

/** Verbatim subtree text with invisible/control characters stripped. */
function visibleText(node: CanonicalDomNode): string {
	if (node.kind === 'text' || node.kind === 'cdata-section') {
		return (node.text ?? '').replace(INVISIBLE_CONTROL, '');
	}
	if (node.kind !== 'element' && node.kind !== 'document' && node.kind !== 'document-fragment') {
		return '';
	}
	let value = '';
	for (const child of node.childNodes) {
		value += visibleText(child);
	}
	return value;
}

/**
 * Create the defined fallback handler (RFC-3203 Story A).
 *
 * The returned handler is stateful per run: it accumulates one frozen issue
 * per dropped element, exposed as `issues`. Create one handler per
 * `canonicalizeProfile` call; concurrent runs must not share an instance.
 */
export function createDefinedFallback(): DefinedFallbackHandler {
	const issues: DefinedFallbackIssue[] = [];

	const report = (
		code: DefinedFallbackIssueCode,
		slot: ProfileSlot,
		tagName: string,
		message: string
	): void => {
		issues.push(Object.freeze({ code, slot, tagName, message }));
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
		const url = semanticUrl(node);
		if (url !== undefined && isDangerousUrlLoose(url)) {
			report(
				'fallback-dropped-dangerous-url',
				slot,
				tagName,
				`element <${tagName}> carried a URL with a rejected scheme and was dropped`
			);
			return [];
		}

		// 3. Invisible control content: nothing readable to preserve.
		if (!hasElementChild(node) && visibleText(node).trim() === '') {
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
		}
	});
}
