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

import type { ProfileCalloutFold, ProfileCalloutKind, ProfileMediaSource, ProfileSourceLocation } from '../../profile/nodes';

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
 * Restricted, semantic-only element payload (RFC-3202 Story B/C).
 *
 * The port deliberately exposes *no* arbitrary DOM attributes
 * (`class`, `id`, `data-*`, `style`, event handlers): adapters map the
 * elements they adapt onto one closed semantic role, or omit `semantics`
 * entirely. The canonicalizer consumes these roles as-is and never
 * re-reads raw attributes.
 *
 * Story C adds the verbatim-value roles. The DOM-facing adapter derives
 * them from already-protected evidence (e.g. `data-lang`, `data-latex`,
 * `data-callout`, footnote backlink ids resolved by the footnote handler)
 * before adaptation; the canonicalizer never inspects raw attributes
 * itself and never parses URLs.
 *
 * Field rules:
 * - `href` / `src` are the adapter-provided safe semantic strings — already
 *   sanitized and, when applicable, already resolved by the DOM-facing host
 *   integration. Relative references are legal here; the canonicalizer
 *   stores them verbatim and never resolves URLs itself.
 * - optional text fields (`title`, `alt`) are omitted (not `undefined`) when
 *   the source carries none, so absence stays distinguishable from empty.
 * - `level` is the closed heading range 1-6; `ordered` / `header` are
 *   booleans. Adapters must validate before adapting; the canonicalizer
 *   defensively checks and reports instead of trusting.
 */
export type CanonicalElementSemantics =
	| { readonly role: 'heading'; readonly level: number }
	| { readonly role: 'list'; readonly ordered: boolean; readonly start?: number }
	| { readonly role: 'link'; readonly href: string; readonly title?: string }
	| {
			readonly role: 'image';
			readonly src: string;
			readonly alt?: string;
			readonly title?: string;
		}
	| { readonly role: 'table-cell'; readonly header: boolean; readonly rowSpan?: number; readonly colSpan?: number }
	| {
			/** Verbatim code text: whitespace is preserved exactly, never collapsed. */
			readonly role: 'code-block';
			readonly value: string;
			/** Language identifier mapped from safe evidence (e.g. `data-lang`); omitted when unknown. */
			readonly language?: string;
		}
	| {
			/** Verbatim inline code span text; whitespace is preserved exactly. */
			readonly role: 'code-inline';
			readonly value: string;
		}
	| {
			/** Verbatim display-math LaTeX value; the canonicalizer never parses it. */
			readonly role: 'math-block';
			readonly value: string;
		}
	| {
			/** Verbatim inline LaTeX value; the canonicalizer never parses it. */
			readonly role: 'math-inline';
			readonly value: string;
		}
	| {
			/** Footnote reference id as resolved by the DOM-facing footnote handler. */
			readonly role: 'footnote-ref';
			readonly reference: string;
		}
	| {
			/** Inline typographic subscript (`<sub>`); children are canonicalized inline. */
			readonly role: 'subscript';
		}
	| {
			/** Inline typographic superscript (`<sup>` that is not a footnote marker). */
			readonly role: 'superscript';
		}
	| {
			/**
			 * Block-level video evidence (RFC-6201 canonical media contract).
			 * `sources` is the ordered candidate list built from the `<video src>`
			 * attribute (first, when present) plus each nested `<source src>`;
			 * adapters must not emit the role with an empty list. `type` carries
			 * verbatim MIME-type evidence from the `<source>` element only. `poster`
			 * is the sanitized poster-frame URL (omitted when absent) and
			 * `controls` is the boolean controls-evidence flag.
			 */
			readonly role: 'video';
			readonly sources: readonly ProfileMediaSource[];
			readonly poster?: string;
			readonly controls: boolean;
		}
	| {
			/** Callout kind mapped from safe evidence (e.g. `data-callout`) onto the closed Profile set. */
			readonly role: 'callout';
			readonly calloutKind: ProfileCalloutKind;
			/** Verbatim title text lifted from safe evidence (`data-callout-title`); omitted when defaulted upstream. */
			readonly title?: string;
			/** Fold marker narrowed from `data-callout-fold` evidence: `-` collapsed, `+` open-but-foldable. */
			readonly fold?: ProfileCalloutFold;
		};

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
 * - `semantics` is present only for `element` nodes the adapter mapped onto
 *   a semantic role (Story B; see {@link CanonicalElementSemantics}); absent
 *   otherwise.
 * - `childNodes` is a frozen static snapshot (empty for leaves).
 * - `location` is the optional already-validated source position; `undefined`
 *   when the host cannot report one.
 */
export interface CanonicalDomNode {
	readonly kind: CanonicalDomNodeKind;
	readonly tagName: string | undefined;
	readonly text: string | undefined;
	readonly semantics?: CanonicalElementSemantics;
	/** Temporary semantic target evidence; never copied into the Profile. */
	readonly anchor?: string;
	readonly checked?: boolean;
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
		...(node.anchor === undefined ? {} : { anchor: node.anchor }),
		...(node.checked === undefined ? {} : { checked: node.checked }),
		text: node.text,
		semantics: node.semantics === undefined ? undefined : Object.freeze({ ...node.semantics }),
		childNodes: Object.freeze([...node.childNodes]),
		location: node.location
	});
}
