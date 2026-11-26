/**
 * RFC-3101 Story A — Profile node primitives.
 *
 * DOM-free domain model for the closed-set `ProfileNode` algebra. Story A
 * delivers only the foundation shared by every later node kind:
 *
 * - `NodeId`: engine-minted node identity with a validated wire format.
 * - `ProfileSourceLocation`: where a node came from in the source document.
 * - A minimal discriminated union (`text`, `document`, `unknownBlock`,
 *   `unknownInline`) with readonly `children` rules and safe (freezing,
 *   copying) constructors.
 *
 * Story B adds the block closed set (in this module): headings, paragraphs,
 * blockquotes, lists, code, math, tables, figures, callouts and thematic
 * breaks, with child types restricted to the legal block/inline foundation.
 * Story C adds the inline closed set (also in this module): emphasis, strong,
 * delete, inline code, inline math, links, images, breaks and footnote
 * references, plus the `assertNeverProfileNode` exhaustiveness gate.
 * Metadata, resources and document-level schema belong to RFC-3102; runtime
 * validation
 * beyond ID and location format (e.g. heading levels or callout kinds from
 * untrusted input) belongs to RFC-3103.
 *
 * Module constraints:
 * - DOM-free: no imports at all (no Document/Element/host globals, no
 *   linkedom/JSDOM/browser classes). It can be imported in any environment
 *   without a DOM implementation.
 * - No global or module-level mutable state; every function is pure and every
 *   constructor returns freshly frozen objects, so concurrent pipeline runs
 *   cannot share or leak state.
 * - Nodes never carry DOM `class`/`id`/`style`/event-handler attributes; the
 *   only identity is the engine-minted `NodeId`, never a raw DOM id.
 */

declare const nodeIdBrand: unique symbol;

/**
 * Identity of one Profile node inside a single document Profile.
 *
 * A branded string in the canonical format `n` followed by a positive decimal
 * integer without leading zeros (e.g. `n1`, `n42`). The brand can only be
 * attached via {@link createNodeId}, so arbitrary strings — and raw DOM ids,
 * which must never be reused as Profile ids — cannot sneak into node fields.
 * Duplicate-id and dangling-reference checks are RFC-3103 Story B.
 */
export type NodeId = string & { readonly [nodeIdBrand]: true };

/** Canonical `NodeId` wire format: `n` + digits, no leading zeros, no sign. */
const NODE_ID_PATTERN = /^n[1-9][0-9]*$/;

/**
 * Source position of a node in the original document, 1-based line/column
 * pairs. Positions refer to the input the normalizer read; once a Profile is
 * built, later stages must not reach back into the DOM to refine them.
 */
export interface ProfileSourceLocation {
	/** 1-based line where the node starts. */
	readonly startLine: number;
	/** 1-based column where the node starts. */
	readonly startColumn: number;
	/** 1-based line where the node ends (inclusive). */
	readonly endLine: number;
	/** 1-based column where the node ends (inclusive). */
	readonly endColumn: number;
}

/**
 * Fields shared by every Profile node. `location` is optional: canonicalized
 * or recovered nodes may have no meaningful source span. It is omitted (not
 * `undefined`) when unknown so serialized Profiles stay stable.
 */
interface ProfileNodeBase {
	readonly id: NodeId;
	readonly location?: ProfileSourceLocation;
	/**
	 * Stable provenance entry ids (RFC-3302 Story B). Nodes carry references
	 * only — never entry history, evidence or DOM data; the referenced
	 * entries live in the document profile's top-level provenance registry.
	 * Omitted (not `undefined`) when the node has no provenance, so
	 * serialized Profiles stay stable. Ref format validation belongs to the
	 * RFC-3103 validator.
	 */
	readonly provenanceRefs?: readonly string[];
}

/** A text run. Leaf node: text never has `children`. */
export interface ProfileTextNode extends ProfileNodeBase {
	readonly kind: "text";
	/** Raw text content. Whitespace collapsing is the canonicalizer's job. */
	readonly value: string;
}

/**
 * Root node of a document Profile's `content` tree. The root intentionally
 * keeps the widest node union: extraction may surface stray top-level nodes
 * before canonicalization, and structural validation is RFC-3103 work. The
 * tight `ProfileBlockNode` contract is enforced by the Story B block
 * constructors instead.
 */
export interface ProfileDocumentNode extends ProfileNodeBase {
	readonly kind: "document";
	/** Frozen node list; copied on construction, never aliased to caller data. */
	readonly children: readonly ProfileNode[];
}

/**
 * Defined block-level degradation for structures outside the closed set.
 * Unknown content is recorded, never silently dropped; `reason` is a stable
 * machine-readable code assigned by the normalizer, not free-form DOM data.
 */
export interface ProfileUnknownBlockNode extends ProfileNodeBase {
	readonly kind: "unknownBlock";
	/** Stable machine-readable reason code (e.g. `unsupported-element`). */
	readonly reason: string;
	/** Preserved subtree so nested content is not lost by the downgrade. */
	readonly children: readonly ProfileNode[];
}

/**
 * Inline-level counterpart of {@link ProfileUnknownBlockNode}: the defined
 * degradation for unknown inline content, preserving the nested subtree.
 */
export interface ProfileUnknownInlineNode extends ProfileNodeBase {
	readonly kind: "unknownInline";
	/** Stable machine-readable reason code (e.g. `unsupported-element`). */
	readonly reason: string;
	/** Preserved subtree so nested content is not lost by the downgrade. */
	readonly children: readonly ProfileNode[];
}

/**
 * Inline emphasis (`<em>`-style stress). Children are inline content only,
 * so block nodes are structurally impossible inside emphasis.
 */
export interface ProfileEmphasisNode extends ProfileNodeBase {
	readonly kind: "emphasis";
	readonly children: readonly ProfileInlineNode[];
}

/** Inline strong importance (`<strong>`-style). Children are inline-only. */
export interface ProfileStrongNode extends ProfileNodeBase {
	readonly kind: "strong";
	readonly children: readonly ProfileInlineNode[];
}

/** Inline strikethrough/deletion (`<del>`/`<s>`). Children are inline-only. */
export interface ProfileDeleteNode extends ProfileNodeBase {
	readonly kind: "delete";
	readonly children: readonly ProfileInlineNode[];
}

/**
 * Inline subscript (`<sub>`-style typographic shift below the baseline).
 * Children are inline-only. Footnote markers never map here: a `<sup
 * id="fnref:*">` citation is canonicalized as `footnoteRef` instead.
 */
export interface ProfileSubscriptNode extends ProfileNodeBase {
	readonly kind: "subscript";
	readonly children: readonly ProfileInlineNode[];
}

/**
 * Inline superscript (`<sup>`-style typographic shift above the baseline).
 * Children are inline-only. Non-footnote `sup` elements map here; footnote
 * citation markers map to `footnoteRef` instead.
 */
export interface ProfileSuperscriptNode extends ProfileNodeBase {
	readonly kind: "superscript";
	readonly children: readonly ProfileInlineNode[];
}

/**
 * An inline code span. Leaf node holding the raw code text in `value`:
 * mirroring CommonMark code spans, nested inline nodes are unrepresentable.
 */
export interface ProfileCodeInlineNode extends ProfileNodeBase {
	readonly kind: "codeInline";
	readonly value: string;
}

/**
 * An inline math expression holding its serialized formula (e.g. TeX source).
 * Leaf node: it carries no `children`.
 */
export interface ProfileMathInlineNode extends ProfileNodeBase {
	readonly kind: "mathInline";
	readonly value: string;
}

/**
 * A hyperlink. Carries only safe semantic fields: `href` (already resolved
 * and sanitized by the producer — URL safety is pipeline work owned by the
 * DOM-facing stages, not this DOM-free model), an optional `title`, and
 * inline children. There is deliberately no arbitrary-`attributes`,
 * `class`, `style` or DOM-`id` escape hatch; resource-table indirection and
 * deduplication belong to RFC-3102.
 */
export interface ProfileLinkNode extends ProfileNodeBase {
	readonly kind: "link";
	readonly href: string;
	/** Resolved same-document target, never a source DOM id. */
	readonly targetId?: NodeId;
	readonly title?: string;
	readonly children: readonly ProfileInlineNode[];
}

/**
 * An inline image. Leaf node with only safe semantic fields: `src`
 * (resolved and sanitized URL, see {@link ProfileLinkNode}), optional `alt`
 * text — omitted when the source carries no alt attribute, so an absent alt
 * stays distinguishable from `alt=""` — and an optional `title`. Images
 * never nest inline content; resource deduplication belongs to RFC-3102.
 */
export interface ProfileImageNode extends ProfileNodeBase {
	readonly kind: "image";
	readonly src: string;
	readonly alt?: string;
	readonly title?: string;
}

/** A hard line break inside inline content. Leaf: it carries no `children`. */
export interface ProfileBreakNode extends ProfileNodeBase {
	readonly kind: "break";
}

/**
 * A footnote reference inside inline content. Leaf node carrying the
 * normalized footnote label in `reference`; binding that label to a
 * document-level footnote definition (and dangling-reference checking) is
 * RFC-3102/3103 work, so Story C only fixes the inline shape.
 */
export interface ProfileFootnoteRefNode extends ProfileNodeBase {
	readonly kind: "footnoteRef";
	readonly reference: string;
}

/**
 * Inline content closed set as of Story C: the inline kinds legal inside
 * inline slots (heading/paragraph children, table cells, figure captions and
 * nested emphasis-like wrappers). Constraining inline slots to this type
 * means `document` and block nodes can never occupy them, and the only
 * "unknown" allowed inline is the defined inline degradation — no arbitrary
 * primitive or block can bypass the contract.
 */
export type ProfileInlineNode =
	| ProfileTextNode
	| ProfileEmphasisNode
	| ProfileStrongNode
	| ProfileDeleteNode
	| ProfileSubscriptNode
	| ProfileSuperscriptNode
	| ProfileCodeInlineNode
	| ProfileMathInlineNode
	| ProfileLinkNode
	| ProfileImageNode
	| ProfileBreakNode
	| ProfileFootnoteRefNode
	| ProfileUnknownInlineNode;

/**
 * Block content closed set as of Story B. Block containers (blockquotes,
 * callouts, figures, list items) accept only members of this union, so no raw
 * primitive or inline node can occupy a block slot. `document` is
 * root-only and `listItem` is legal only inside a `list`, so both are
 * deliberately absent; the only "unknown" allowed is the defined block
 * degradation.
 */
export type ProfileBlockNode =
	| ProfileHeadingNode
	| ProfileParagraphNode
	| ProfileBlockquoteNode
	| ProfileListNode
	| ProfileCodeBlockNode
	| ProfileMathBlockNode
	| ProfileTableNode
	| ProfileFigureNode
	| ProfileMediaNode
	| ProfileCalloutNode
	| ProfileThematicBreakNode
	| ProfileUnknownBlockNode;

/** Closed set of ATX heading levels, mirroring CommonMark 1-6. */
export type ProfileHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Closed set of callout categories.
 *
 * RFC-5102 Story C: the initial GFM alert set is widened to the full
 * documented callout vocabulary (GitHub alerts, Bootstrap alerts, Hugo/
 * Docsy admonitions and the Obsidian callout types including their
 * documented aliases), mirroring `handlers/callouts/evidence-contracts`
 * `CALLOUT_KINDS`. The set stays closed: raw DOM values outside it are
 * never leaked into a Profile (they degrade to `note` upstream or are not
 * adapted at all).
 */
export type ProfileCalloutKind =
	| "note"
	| "abstract"
	| "summary"
	| "tldr"
	| "info"
	| "todo"
	| "tip"
	| "hint"
	| "important"
	| "success"
	| "check"
	| "done"
	| "question"
	| "help"
	| "faq"
	| "warning"
	| "caution"
	| "attention"
	| "failure"
	| "fail"
	| "missing"
	| "danger"
	| "error"
	| "bug"
	| "example"
	| "quote"
	| "cite";

/** Collapse marker: `'-'` collapsed, `'+'` collapsible but open. */
export type ProfileCalloutFold = "-" | "+";

/** A section heading. Children are inline content. */
export interface ProfileHeadingNode extends ProfileNodeBase {
	readonly kind: "heading";
	readonly level: ProfileHeadingLevel;
	readonly children: readonly ProfileInlineNode[];
}

/** A paragraph of inline content. */
export interface ProfileParagraphNode extends ProfileNodeBase {
	readonly kind: "paragraph";
	readonly children: readonly ProfileInlineNode[];
}

/** A quoted block whose children are block content. */
export interface ProfileBlockquoteNode extends ProfileNodeBase {
	readonly kind: "blockquote";
	readonly children: readonly ProfileBlockNode[];
}

/**
 * An ordered (`<ol>`) or unordered (`<ul>`) list. `items` accepts only
 * {@link ProfileListItemNode}s, so a bare list item can never appear outside
 * a list.
 */
export interface ProfileListNode extends ProfileNodeBase {
	readonly kind: "list";
	readonly ordered: boolean;
	/** Nonnegative ordered-list start, at most nine digits (Markdown compatible). */
	readonly start?: number;
	readonly items: readonly ProfileListItemNode[];
}

/**
 * One list entry. Children are block content so nested lists, code blocks and
 * multi-paragraph items stay representable; a tight item wraps its run in a
 * `paragraph`, decided by the normalizer.
 */
export interface ProfileListItemNode extends ProfileNodeBase {
	readonly kind: "listItem";
	/** Omitted for ordinary items; false/true for incomplete/completed tasks. */
	readonly checked?: boolean;
	readonly children: readonly ProfileBlockNode[];
}

/** A preformatted code block. `language` is omitted when unknown. */
export interface ProfileCodeBlockNode extends ProfileNodeBase {
	readonly kind: "codeBlock";
	readonly value: string;
	readonly language?: string;
}

/** A display-math block holding its serialized formula (e.g. TeX source). */
export interface ProfileMathBlockNode extends ProfileNodeBase {
	readonly kind: "mathBlock";
	readonly value: string;
}

/** Table rows and cells are data within one table, without separate node ids. */
export interface ProfileTableCell {
	readonly header: boolean;
	readonly rowSpan?: number;
	readonly colSpan?: number;
	readonly children: readonly ProfileBlockNode[];
}
export interface ProfileTableRow {
	readonly section?: 'head' | 'body' | 'foot';
	readonly cells: readonly ProfileTableCell[];
}
export interface ProfileTableNode extends ProfileNodeBase {
	readonly kind: "table";
	readonly caption?: readonly ProfileInlineNode[];
	readonly rows: readonly ProfileTableRow[];
}

/**
 * A self-contained exhibit (code, math, table, ...) with an optional inline
 * caption. Embedded resources (images, audio) belong to RFC-3102.
 */
export interface ProfileFigureNode extends ProfileNodeBase {
	readonly kind: "figure";
	readonly children: readonly ProfileBlockNode[];
	readonly caption?: readonly ProfileInlineNode[];
}

/** An admonition box with a closed-set category and block content. */
export interface ProfileCalloutNode extends ProfileNodeBase {
	readonly kind: "callout";
	readonly calloutKind: ProfileCalloutKind;
	/** Optional verbatim title; omitted (not `undefined`) when the source has none. */
	readonly title?: string;
	/** Optional fold marker (`-` collapsed / `+` open-but-foldable); omitted when not foldable. */
	readonly fold?: ProfileCalloutFold;
	readonly children: readonly ProfileBlockNode[];
}

/** A horizontal rule. Leaf node: thematic breaks never have `children`. */
export interface ProfileThematicBreakNode extends ProfileNodeBase {
	readonly kind: "thematicBreak";
}

/**
 * One media source candidate (the `<video src>` attribute or one nested
 * `<source>` element). `src` is the adapter-provided safe semantic string,
 * stored verbatim; `type` is MIME-type evidence from the source element,
 * omitted when the source carries none.
 */
export interface ProfileMediaSource {
	readonly src: string;
	readonly type?: string;
}

/**
 * A block-level media element (RFC-6201 canonical media contract). The
 * initial closed set covers exactly `video`; `sources` is the fail-closed
 * ordered candidate list (a media element with zero admissible sources is
 * never built), `poster` is the sanitized poster-frame URL (omitted when
 * absent or rejected), and `controls` is the boolean controls-evidence
 * flag. No arbitrary DOM attributes ever cross into the node.
 */
export interface ProfileMediaNode extends ProfileNodeBase {
	readonly kind: "media";
	readonly mediaKind: "video";
	readonly sources: readonly ProfileMediaSource[];
	readonly poster?: string;
	readonly controls: boolean;
}

/**
 * The Profile node algebra. Story A shipped the primitives, Story B the
 * block kinds and Story C the inline kinds, so this union is now the
 * complete RFC-3101 initial closed set. Exhaustive switches over it must
 * narrow every member explicitly and gate the `default` path with
 * {@link assertNeverProfileNode} (see {@link normalizeProfileNodeKind}) so
 * new kinds fail loudly.
 */
export type ProfileNode =
	| ProfileTextNode
	| ProfileDocumentNode
	| ProfileUnknownBlockNode
	| ProfileUnknownInlineNode
	| ProfileHeadingNode
	| ProfileParagraphNode
	| ProfileBlockquoteNode
	| ProfileListNode
	| ProfileListItemNode
	| ProfileCodeBlockNode
	| ProfileMathBlockNode
	| ProfileTableNode
	| ProfileFigureNode
	| ProfileMediaNode
	| ProfileCalloutNode
	| ProfileThematicBreakNode
	| ProfileEmphasisNode
	| ProfileStrongNode
	| ProfileDeleteNode
	| ProfileSubscriptNode
	| ProfileSuperscriptNode
	| ProfileCodeInlineNode
	| ProfileMathInlineNode
	| ProfileLinkNode
	| ProfileImageNode
	| ProfileBreakNode
	| ProfileFootnoteRefNode;

/** Closed set of Profile node kinds: primitives, Story B blocks, Story C inlines. */
export type ProfileNodeKind =
	| "text"
	| "document"
	| "unknownBlock"
	| "unknownInline"
	| "heading"
	| "paragraph"
	| "blockquote"
	| "list"
	| "listItem"
	| "codeBlock"
	| "mathBlock"
	| "table"
	| "figure"
	| "media"
	| "callout"
	| "thematicBreak"
	| "emphasis"
	| "strong"
	| "delete"
	| "subscript"
	| "superscript"
	| "codeInline"
	| "mathInline"
	| "link"
	| "image"
	| "break"
	| "footnoteRef";

/** Closed set of machine-readable construction/validation issue codes. */
export type ProfileNodeIssueCode =
	"invalid-node-id" | "invalid-source-location";

/** Structured, stable construction issue. Never thrown. */
export interface ProfileNodeIssue {
	readonly code: ProfileNodeIssueCode;
	readonly message: string;
}

/** Discriminated `createNodeId` result; check `ok` before reading `id`. */
export type NodeIdValidation =
	| { readonly ok: true; readonly id: NodeId }
	| { readonly ok: false; readonly error: ProfileNodeIssue };

/** Discriminated `createSourceLocation` result; check `ok` before reading. */
export type SourceLocationValidation =
	| { readonly ok: true; readonly location: ProfileSourceLocation }
	| { readonly ok: false; readonly error: ProfileNodeIssue };

/**
 * Pure `NodeId` format predicate over untrusted strings (e.g. deserialized
 * Profile payloads). Does not throw and does not mint ids.
 */
export function isValidNodeId(value: string): boolean {
	return NODE_ID_PATTERN.test(value);
}

/**
 * Mint a `NodeId` from an untrusted string, purely and without throwing.
 *
 * The value is validated against the canonical format exactly as given — no
 * trimming or normalization — so two spellings of one id cannot both pass
 * (`n01` is rejected, only `n1` is canonical).
 */
export function createNodeId(value: string): NodeIdValidation {
	if (!isValidNodeId(value)) {
		return {
			ok: false,
			error: createProfileNodeIssue(
				"invalid-node-id",
				`node id must match n<positive integer> without leading zeros, got '${value}'`,
			),
		};
	}
	return { ok: true, id: value as NodeId };
}

/**
 * Validate and freeze a source location, purely and without throwing.
 *
 * Rules, in deterministic order:
 * 1. All four coordinates must be integers >= 1 (positions are 1-based).
 * 2. The span must be ordered: a later end line, or the same line with an
 *    end column at or after the start column.
 *
 * The returned location is a frozen copy; the caller's object is never aliased.
 */
export function createSourceLocation(
	location: ProfileSourceLocation,
): SourceLocationValidation {
	const { startLine, startColumn, endLine, endColumn } = location;
	const coordinates: ReadonlyArray<[number, string]> = [
		[startLine, "startLine"],
		[startColumn, "startColumn"],
		[endLine, "endLine"],
		[endColumn, "endColumn"],
	];
	for (const [value, name] of coordinates) {
		if (!Number.isInteger(value) || value < 1) {
			return {
				ok: false,
				error: createProfileNodeIssue(
					"invalid-source-location",
					`source location ${name} must be an integer >= 1, got ${value}`,
				),
			};
		}
	}
	const ordered =
		startLine < endLine ||
		(startLine === endLine && startColumn <= endColumn);
	if (!ordered) {
		return {
			ok: false,
			error: createProfileNodeIssue(
				"invalid-source-location",
				`source location end (${endLine}:${endColumn}) must not precede start (${startLine}:${startColumn})`,
			),
		};
	}
	return {
		ok: true,
		location: Object.freeze({ startLine, startColumn, endLine, endColumn }),
	};
}

/**
 * Create a frozen text node. The node itself is frozen; text nodes are leaves
 * and carry no `children`.
 */
export function createTextNode(
	id: NodeId,
	value: string,
	location?: ProfileSourceLocation,
): ProfileTextNode {
	const node: ProfileTextNode = { kind: "text", id, value };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen document (root) node. `children` is copied into a frozen
 * array, so later mutation of the caller's array cannot change the node.
 */
export function createDocumentNode(
	id: NodeId,
	children: readonly ProfileNode[],
	location?: ProfileSourceLocation,
): ProfileDocumentNode {
	const node: ProfileDocumentNode = {
		kind: "document",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen block-level unknown (degradation) node with a
 * machine-readable `reason` code and a copied, frozen `children` list (empty
 * when omitted).
 */
export function createUnknownBlockNode(
	id: NodeId,
	reason: string,
	children?: readonly ProfileNode[],
	location?: ProfileSourceLocation,
): ProfileUnknownBlockNode {
	const node: ProfileUnknownBlockNode = {
		kind: "unknownBlock",
		id,
		reason,
		children: frozenChildren(children ?? []),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen inline-level unknown (degradation) node. Same contract as
 * {@link createUnknownBlockNode}, for unknown inline content.
 */
export function createUnknownInlineNode(
	id: NodeId,
	reason: string,
	children?: readonly ProfileNode[],
	location?: ProfileSourceLocation,
): ProfileUnknownInlineNode {
	const node: ProfileUnknownInlineNode = {
		kind: "unknownInline",
		id,
		reason,
		children: frozenChildren(children ?? []),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen emphasis node. `children` is copied into a frozen array
 * of inline nodes; block children are rejected at the type level.
 */
export function createEmphasisNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileEmphasisNode {
	const node: ProfileEmphasisNode = {
		kind: "emphasis",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen strong node with copied, frozen inline children. */
export function createStrongNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileStrongNode {
	const node: ProfileStrongNode = {
		kind: "strong",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen delete (strikethrough) node with frozen inline children. */
export function createDeleteNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileDeleteNode {
	const node: ProfileDeleteNode = {
		kind: "delete",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen subscript node with copied, frozen inline children. */
export function createSubscriptNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileSubscriptNode {
	const node: ProfileSubscriptNode = {
		kind: "subscript",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen superscript node with copied, frozen inline children. */
export function createSuperscriptNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileSuperscriptNode {
	const node: ProfileSuperscriptNode = {
		kind: "superscript",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen inline code span. Leaf: the code text never has
 * `children`, matching CommonMark code spans.
 */
export function createCodeInlineNode(
	id: NodeId,
	value: string,
	location?: ProfileSourceLocation,
): ProfileCodeInlineNode {
	const node: ProfileCodeInlineNode = { kind: "codeInline", id, value };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen inline math node. Leaf: it carries no `children`. */
export function createMathInlineNode(
	id: NodeId,
	value: string,
	location?: ProfileSourceLocation,
): ProfileMathInlineNode {
	const node: ProfileMathInlineNode = { kind: "mathInline", id, value };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen link node. `href` is stored exactly as given: resolution
 * and sanitization happen upstream in the DOM-facing stages, and the node
 * model exposes only the safe semantic fields (`href`, `title`, inline
 * children) with no arbitrary-attribute escape hatch. `title` is omitted
 * when unknown.
 */
export function createLinkNode(
	id: NodeId,
	href: string,
	children: readonly ProfileInlineNode[],
	title?: string,
	location?: ProfileSourceLocation,
): ProfileLinkNode {
	const untitled: ProfileLinkNode = {
		kind: "link",
		id,
		href,
		children: frozenChildren(children),
	};
	const node: ProfileLinkNode =
		title === undefined ? untitled : { ...untitled, title };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen image (leaf) node. `src` is stored exactly as given — see
 * {@link createLinkNode}. `alt` and `title` are omitted when unknown, so an
 * absent alt stays distinguishable from an explicitly empty one.
 */
export function createImageNode(
	id: NodeId,
	src: string,
	alt?: string,
	title?: string,
	location?: ProfileSourceLocation,
): ProfileImageNode {
	let node: ProfileImageNode = { kind: "image", id, src };
	if (alt !== undefined) {
		node = { ...node, alt };
	}
	if (title !== undefined) {
		node = { ...node, title };
	}
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen hard break node. Leaf: it carries no `children`. */
export function createBreakNode(
	id: NodeId,
	location?: ProfileSourceLocation,
): ProfileBreakNode {
	const node: ProfileBreakNode = { kind: "break", id };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen footnote reference node. Leaf: it carries no `children`. */
export function createFootnoteRefNode(
	id: NodeId,
	reference: string,
	location?: ProfileSourceLocation,
): ProfileFootnoteRefNode {
	const node: ProfileFootnoteRefNode = { kind: "footnoteRef", id, reference };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen heading node. `level` is constrained 1-6 at the type level;
 * validating untrusted runtime levels belongs to RFC-3103.
 */
export function createHeadingNode(
	id: NodeId,
	level: ProfileHeadingLevel,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileHeadingNode {
	const node: ProfileHeadingNode = {
		kind: "heading",
		id,
		level,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen paragraph node with copied, frozen inline children. */
export function createParagraphNode(
	id: NodeId,
	children: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileParagraphNode {
	const node: ProfileParagraphNode = {
		kind: "paragraph",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen blockquote node with copied, frozen block children. */
export function createBlockquoteNode(
	id: NodeId,
	children: readonly ProfileBlockNode[],
	location?: ProfileSourceLocation,
): ProfileBlockquoteNode {
	const node: ProfileBlockquoteNode = {
		kind: "blockquote",
		id,
		children: frozenChildren(children),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen list node; `items` is copied into a frozen array. */
export function createListNode(
	id: NodeId,
	ordered: boolean,
	items: readonly ProfileListItemNode[],
	location?: ProfileSourceLocation,
	start?: number,
): ProfileListNode {
	const node: ProfileListNode = {
		kind: "list",
		id,
		ordered,
		items: frozenChildren(items),
		...(start === undefined ? {} : { start }),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen list item node with copied, frozen block children. */
export function createListItemNode(
	id: NodeId,
	children: readonly ProfileBlockNode[],
	location?: ProfileSourceLocation,
	checked?: boolean,
): ProfileListItemNode {
	const node: ProfileListItemNode = {
		kind: "listItem",
		id,
		children: frozenChildren(children),
		...(checked === undefined ? {} : { checked }),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen code block node. `language` is omitted when not given. */
export function createCodeBlockNode(
	id: NodeId,
	value: string,
	language?: string,
	location?: ProfileSourceLocation,
): ProfileCodeBlockNode {
	const node: ProfileCodeBlockNode =
		language === undefined
			? { kind: "codeBlock", id, value }
			: { kind: "codeBlock", id, value, language };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen display-math block node. */
export function createMathBlockNode(
	id: NodeId,
	value: string,
	location?: ProfileSourceLocation,
): ProfileMathBlockNode {
	const node: ProfileMathBlockNode = { kind: "mathBlock", id, value };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Copy the finite table structure, retaining only semantic fields. */
export function createTableNode(
	id: NodeId,
	rows: readonly ProfileTableRow[],
	caption?: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileTableNode {
	const node: ProfileTableNode = {
		kind: 'table', id,
		rows: Object.freeze(rows.map(row => Object.freeze({
			...(row.section === undefined ? {} : { section: row.section }),
			cells: Object.freeze(row.cells.map(cell => Object.freeze({
				header: cell.header,
				...(cell.rowSpan === undefined ? {} : { rowSpan: cell.rowSpan }),
				...(cell.colSpan === undefined ? {} : { colSpan: cell.colSpan }),
				children: frozenChildren(cell.children),
			}))),
		}))),
		...(caption === undefined ? {} : { caption: frozenChildren(caption) }),
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen figure node. `caption` is omitted when not given. */
export function createFigureNode(
	id: NodeId,
	children: readonly ProfileBlockNode[],
	caption?: readonly ProfileInlineNode[],
	location?: ProfileSourceLocation,
): ProfileFigureNode {
	const uncaptioned: ProfileFigureNode = {
		kind: "figure",
		id,
		children: frozenChildren(children),
	};
	const node: ProfileFigureNode =
		caption === undefined
			? uncaptioned
			: { ...uncaptioned, caption: frozenChildren(caption) };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/** Create a frozen callout node with a closed-set `calloutKind`. */
export function createCalloutNode(
	id: NodeId,
	calloutKind: ProfileCalloutKind,
	children: readonly ProfileBlockNode[],
	location?: ProfileSourceLocation,
	title?: string,
	fold?: ProfileCalloutFold,
): ProfileCalloutNode {
	const node: ProfileCalloutNode = {
		kind: "callout",
		id,
		calloutKind,
		children: frozenChildren(children),
	};
	const titled = title === undefined ? node : { ...node, title };
	const folded = fold === undefined ? titled : { ...titled, fold };
	return Object.freeze(location === undefined ? folded : { ...folded, location });
}

/** Create a frozen thematic break node. Leaf: it carries no `children`. */
export function createThematicBreakNode(
	id: NodeId,
	location?: ProfileSourceLocation,
): ProfileThematicBreakNode {
	const node: ProfileThematicBreakNode = { kind: "thematicBreak", id };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen media node. `sources` is copied and frozen entry-by-entry;
 * callers must not pass an empty list (the canonicalizer drops a media
 * element with no admissible source instead of building an empty node).
 * `poster` is omitted when unknown.
 */
export function createMediaNode(
	id: NodeId,
	mediaKind: "video",
	sources: readonly ProfileMediaSource[],
	controls: boolean,
	poster?: string,
	location?: ProfileSourceLocation,
): ProfileMediaNode {
	const node: ProfileMediaNode = {
		kind: "media",
		id,
		mediaKind,
		controls,
		sources: Object.freeze(sources.map((source) => Object.freeze({ ...source }))),
	};
	const withPoster = poster === undefined ? node : { ...node, poster };
	return Object.freeze(
		location === undefined ? withPoster : { ...withPoster, location },
	);
}

/**
 * Exhaustiveness gate for Profile node switches. In a switch that covers
 * every {@link ProfileNodeKind} member, the `default` branch sees `never`, so
 * calling this helper there type-checks. Adding a kind without handling it
 * turns the call site into a compile error, and a value that still slips
 * through at runtime (e.g. from an unvalidated payload) fails loudly with a
 * diagnostic dump instead of being silently mishandled.
 */
export function assertNeverProfileNode(value: never): never {
	throw new Error(
		`Unhandled ProfileNode value reached an exhaustive switch: ${JSON.stringify(value)}`,
	);
}

/**
 * Closed-set round trip for node kinds. The switch covers every
 * {@link ProfileNodeKind} member explicitly and its `default` branch gates on
 * {@link assertNeverProfileNode}, so adding a `ProfileNodeKind` member is a
 * compile error until this function — and every other switch gated the same
 * way — handles it.
 */
export function normalizeProfileNodeKind(
	kind: ProfileNodeKind,
): ProfileNodeKind {
	switch (kind) {
		case "text":
		case "document":
		case "unknownBlock":
		case "unknownInline":
		case "heading":
		case "paragraph":
		case "blockquote":
		case "list":
		case "listItem":
		case "codeBlock":
		case "mathBlock":
		case "table":
		case "figure":
		case "media":
		case "callout":
		case "thematicBreak":
		case "emphasis":
		case "strong":
		case "delete":
		case "subscript":
		case "superscript":
		case "codeInline":
		case "mathInline":
		case "link":
		case "image":
		case "break":
		case "footnoteRef":
			return kind;
		default:
			return assertNeverProfileNode(kind);
	}
}

/**
 * The closed kind set as runtime data, exhaustively checked against the
 * {@link ProfileNodeKind} union at compile time: `satisfies` rejects unknown
 * entries and the `AssertKindSetExhaustive` line fails to compile if any
 * union member is missing. Order matches the union declaration order.
 */
const PROFILE_NODE_KIND_LIST = [
	"text",
	"document",
	"unknownBlock",
	"unknownInline",
	"heading",
	"paragraph",
	"blockquote",
	"list",
	"listItem",
	"codeBlock",
	"mathBlock",
	"table",
	"figure",
	"media",
	"callout",
	"thematicBreak",
	"emphasis",
	"strong",
	"delete",
	"subscript",
	"superscript",
	"codeInline",
	"mathInline",
	"link",
	"image",
	"break",
	"footnoteRef",
] as const satisfies readonly ProfileNodeKind[];

type AssertKindSetExhaustive<T extends never> = T;
/** Compile-time-only guard: fails to compile if the list misses a union member. */
export type KindSetCoversUnion = AssertKindSetExhaustive<
	Exclude<ProfileNodeKind, (typeof PROFILE_NODE_KIND_LIST)[number]>
>;
/** Frozen runtime list of the closed kind set, in union declaration order. */
export const PROFILE_NODE_KINDS: readonly ProfileNodeKind[] = Object.freeze(
	PROFILE_NODE_KIND_LIST,
);

/**
 * Type guard for untrusted kind strings (e.g. from serialized Profiles).
 * Returns `false` for anything outside the Profile node kind closed set.
 */
export function isProfileNodeKind(value: string): value is ProfileNodeKind {
	switch (value) {
		case "text":
		case "document":
		case "unknownBlock":
		case "unknownInline":
		case "heading":
		case "paragraph":
		case "blockquote":
		case "list":
		case "listItem":
		case "codeBlock":
		case "mathBlock":
		case "table":
		case "figure":
		case "media":
		case "callout":
		case "thematicBreak":
		case "emphasis":
		case "strong":
		case "delete":
		case "subscript":
		case "superscript":
		case "codeInline":
		case "mathInline":
		case "link":
		case "image":
		case "break":
		case "footnoteRef":
			return true;
		default:
			return false;
	}
}

/** Stable accessor for the issue code; avoids reaching into issue internals. */
export function getProfileNodeIssueCode(
	issue: ProfileNodeIssue,
): ProfileNodeIssueCode {
	return issue.code;
}

/**
 * Construct a frozen `ProfileNodeIssue`. Single construction path so shape
 * and immutability policy stay centralized.
 */
export function createProfileNodeIssue(
	code: ProfileNodeIssueCode,
	message: string,
): ProfileNodeIssue {
	return Object.freeze({ code, message });
}

/**
 * Attach stable provenance entry ids to an already-constructed node
 * (RFC-3302 Story B). Returns a new frozen node; the original is untouched.
 * `provenanceRefs` is copied into a frozen array — never aliasing caller
 * data — and is omitted from the returned node when the list is empty. Refs
 * are stored exactly as given; format and registry consistency are the
 * validator's job (RFC-3103), matching the `location`/`level` philosophy.
 */
export function withNodeProvenanceRefs<T extends ProfileNode>(
	node: T,
	provenanceRefs: readonly string[],
): T {
	if (provenanceRefs.length === 0) {
		return node;
	}
	const attached: T & { readonly provenanceRefs: readonly string[] } = {
		...node,
		provenanceRefs: Object.freeze([...provenanceRefs]),
	};
	return Object.freeze(attached);
}

/** Copy a children list into a frozen array; never aliases caller data. */
function frozenChildren<T extends ProfileNode>(
	children: readonly T[],
): readonly T[] {
	return Object.freeze([...children]);
}
