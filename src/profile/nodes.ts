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
 * Story B adds the block closed set and Story C the inline closed set plus the
 * exhaustiveness gate; neither is implemented here. Metadata, resources and
 * document-level schema belong to RFC-3102; runtime validation beyond ID and
 * location format belongs to RFC-3103.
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
}

/** A text run. Leaf node: text never has `children`. */
export interface ProfileTextNode extends ProfileNodeBase {
	readonly kind: 'text';
	/** Raw text content. Whitespace collapsing is the canonicalizer's job. */
	readonly value: string;
}

/**
 * Root node of a document Profile's `content` tree. Children are the top
 * content nodes; the block closed set constraining them arrives in Story B.
 */
export interface ProfileDocumentNode extends ProfileNodeBase {
	readonly kind: 'document';
	/** Frozen node list; copied on construction, never aliased to caller data. */
	readonly children: readonly ProfileNode[];
}

/**
 * Defined block-level degradation for structures outside the closed set.
 * Unknown content is recorded, never silently dropped; `reason` is a stable
 * machine-readable code assigned by the normalizer, not free-form DOM data.
 */
export interface ProfileUnknownBlockNode extends ProfileNodeBase {
	readonly kind: 'unknownBlock';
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
	readonly kind: 'unknownInline';
	/** Stable machine-readable reason code (e.g. `unsupported-element`). */
	readonly reason: string;
	/** Preserved subtree so nested content is not lost by the downgrade. */
	readonly children: readonly ProfileNode[];
}

/**
 * The Profile node algebra. Story A ships only the primitive members; Story B
 * adds block kinds and Story C inline kinds to this same union. Exhaustive
 * switches over it must use {@link normalizeProfileNodeKind} (and, from
 * Story C on, the `assertNeverProfileNode` gate) so new kinds fail loudly.
 */
export type ProfileNode =
	| ProfileTextNode
	| ProfileDocumentNode
	| ProfileUnknownBlockNode
	| ProfileUnknownInlineNode;

/** Closed set of Profile node kinds defined in Story A. */
export type ProfileNodeKind = 'text' | 'document' | 'unknownBlock' | 'unknownInline';

/** Closed set of machine-readable construction/validation issue codes. */
export type ProfileNodeIssueCode = 'invalid-node-id' | 'invalid-source-location';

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
				'invalid-node-id',
				`node id must match n<positive integer> without leading zeros, got '${value}'`
			)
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
export function createSourceLocation(location: ProfileSourceLocation): SourceLocationValidation {
	const { startLine, startColumn, endLine, endColumn } = location;
	const coordinates: ReadonlyArray<[number, string]> = [
		[startLine, 'startLine'],
		[startColumn, 'startColumn'],
		[endLine, 'endLine'],
		[endColumn, 'endColumn']
	];
	for (const [value, name] of coordinates) {
		if (!Number.isInteger(value) || value < 1) {
			return {
				ok: false,
				error: createProfileNodeIssue(
					'invalid-source-location',
					`source location ${name} must be an integer >= 1, got ${value}`
				)
			};
		}
	}
	const ordered =
		startLine < endLine || (startLine === endLine && startColumn <= endColumn);
	if (!ordered) {
		return {
			ok: false,
			error: createProfileNodeIssue(
				'invalid-source-location',
				`source location end (${endLine}:${endColumn}) must not precede start (${startLine}:${startColumn})`
			)
		};
	}
	return { ok: true, location: Object.freeze({ startLine, startColumn, endLine, endColumn }) };
}

/**
 * Create a frozen text node. The node itself is frozen; text nodes are leaves
 * and carry no `children`.
 */
export function createTextNode(id: NodeId, value: string, location?: ProfileSourceLocation): ProfileTextNode {
	const node: ProfileTextNode = { kind: 'text', id, value };
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Create a frozen document (root) node. `children` is copied into a frozen
 * array, so later mutation of the caller's array cannot change the node.
 */
export function createDocumentNode(
	id: NodeId,
	children: readonly ProfileNode[],
	location?: ProfileSourceLocation
): ProfileDocumentNode {
	const node: ProfileDocumentNode = { kind: 'document', id, children: frozenChildren(children) };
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
	location?: ProfileSourceLocation
): ProfileUnknownBlockNode {
	const node: ProfileUnknownBlockNode = {
		kind: 'unknownBlock',
		id,
		reason,
		children: frozenChildren(children ?? [])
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
	location?: ProfileSourceLocation
): ProfileUnknownInlineNode {
	const node: ProfileUnknownInlineNode = {
		kind: 'unknownInline',
		id,
		reason,
		children: frozenChildren(children ?? [])
	};
	return Object.freeze(location === undefined ? node : { ...node, location });
}

/**
 * Closed-set round trip for node kinds. The exhaustive switch (no default
 * branch) makes adding a `ProfileNodeKind` member a compile error until this
 * function — and every other exhaustive switch — handles it explicitly.
 */
export function normalizeProfileNodeKind(kind: ProfileNodeKind): ProfileNodeKind {
	switch (kind) {
		case 'text':
		case 'document':
		case 'unknownBlock':
		case 'unknownInline':
			return kind;
	}
}

/**
 * Type guard for untrusted kind strings (e.g. from serialized Profiles).
 * Returns `false` for anything outside the Story A closed set.
 */
export function isProfileNodeKind(value: string): value is ProfileNodeKind {
	switch (value) {
		case 'text':
		case 'document':
		case 'unknownBlock':
		case 'unknownInline':
			return true;
		default:
			return false;
	}
}

/** Stable accessor for the issue code; avoids reaching into issue internals. */
export function getProfileNodeIssueCode(issue: ProfileNodeIssue): ProfileNodeIssueCode {
	return issue.code;
}

/**
 * Construct a frozen `ProfileNodeIssue`. Single construction path so shape
 * and immutability policy stay centralized.
 */
export function createProfileNodeIssue(code: ProfileNodeIssueCode, message: string): ProfileNodeIssue {
	return Object.freeze({ code, message });
}

/** Copy a children list into a frozen array; never aliases caller data. */
function frozenChildren(children: readonly ProfileNode[]): readonly ProfileNode[] {
	return Object.freeze([...children]);
}
