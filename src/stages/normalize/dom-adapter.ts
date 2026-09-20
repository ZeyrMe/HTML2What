/**
 * RFC-3202 Story A — DOM capability port for the Profile canonicalizer.
 *
 * The canonicalizer (`profile-canonicalizer.ts`) never touches a concrete
 * DOM implementation, host globals or DOM `lib` types. Instead it reads the
 * filtered document tree exclusively through this structural port: the host
 * integration (linkedom, JSDOM, happy-dom, …) adapts its nodes into plain
 * frozen `CanonicalDomNode` records before the visitor runs.
 *
 * Module constraints (mirroring the engineering constraints for DOM-facing
 * code):
 * - No concrete DOM imports (linkedom/jsdom/happy-dom) and no host globals;
 *   the port is expressible by any tree-shaped DOM implementation.
 * - The port exposes only what Story A/B/C canonicalization semantically
 *   needs: node kind, tag name, text and a static child snapshot. Arbitrary
 *   DOM attributes (`class`, `id`, `data-*`, `style`, event handlers) are
 *   deliberately unreachable here — they must never leak into a Profile.
 * - `childNodes` must be a static snapshot: the adapter copies the live
 *   collection once so later DOM mutation cannot change what the
 *   canonicalizer observed.
 */

import type { ProfileSourceLocation } from '../../profile/nodes';

/**
 * Structural node kinds the port can express. Mirrors the DOM node type
 * union without naming any concrete DOM class.
 */
export type CanonicalDomNodeKind =
	| 'document'
	| 'document-fragment'
	| 'document-type'
	| 'element'
	| 'text'
	| 'cdata-section'
	| 'comment'
	| 'processing-instruction';

/**
 * One adapted DOM node: a plain, host-implementation-free record.
 *
 * Field rules (adapters must uphold them; the canonicalizer trusts but
 * defensively checks shape):
 * - `kind` is always present.
 * - `tagName` is defined only for `element` nodes, already lowercased by
 *   the adapter (HTML tag names are ASCII-case-insensitive).
 * - `text` is defined only for `text` / `cdata-section` nodes (raw,
 *   uncollapsed text — whitespace canonicalization is the canonicalizer's
 *   job).
 * - `childNodes` is a frozen static snapshot (empty for leaves).
 * - `location` is the optional already-validated source position; `undefined`
 *   when the host cannot report one.
 */
export interface CanonicalDomNode {
	readonly kind: CanonicalDomNodeKind;
	readonly tagName: string | undefined;
	readonly text: string | undefined;
	readonly childNodes: readonly CanonicalDomNode[];
	readonly location: ProfileSourceLocation | undefined;
}

/**
 * Adapter contract: turn one host tree root into the canonical port shape.
 *
 * The adapter is injected per run; it must be total (never throw for a
 * well-formed host node), must not mutate the host tree, and must not
 * retain host object references in the returned records — only the plain
 * structural data above crosses this boundary.
 */
export interface DomCanonicalizerAdapter<in out THostNode = unknown> {
	/** Adapt a host node (tree root or subtree) into the port shape. */
	adapt(hostNode: THostNode): CanonicalDomNode;
}

/** Internal helper used by adapters: freeze a port node deeply. */
export function freezeCanonicalDomNode(node: CanonicalDomNode): Readonly<CanonicalDomNode> {
	return Object.freeze({
		kind: node.kind,
		tagName: node.tagName,
		text: node.text,
		childNodes: Object.freeze([...node.childNodes]),
		location: node.location
	});
}
