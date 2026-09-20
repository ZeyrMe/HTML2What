/**
 * RFC-4201 Story A — normalization handler ABI contracts.
 *
 * Pure types and pure data only: this module defines the stable ABI that
 * published TypeScript handlers implement. Runtime validation of params and
 * results (Story B, RFC-4202) and example handlers (Story C) are deliberately
 * out of scope here.
 *
 * Module constraints (mirroring the engineering constraints):
 * - Pure and DOM-free: no imports besides type-only contracts, no host
 *   globals (no `fetch`, no `storage`, no `chrome.*`), no concrete
 *   linkedom/JSDOM/browser classes, no exporter access. A handler expressed
 *   against this ABI cannot reach anything beyond the injected
 *   {@link HandlerContext}.
 * - No `any`, no type-escape assertions, no metaprogramming. Handlers are
 *   ordinary published TypeScript code, never remote JavaScript.
 * - Every context shape is readonly; `applies` must stay read-only and cheap;
 *   `run` may only mutate the passed working subtree or return data.
 *
 * `stage` is closed to `recover`/`normalize`; `find`/`filter` use their own
 * contracts (RFC-2201) and must not be expressed as handlers.
 */

import type { DiagnosticRecord } from '../diagnostics/catalog';
import type { ProvenanceInput } from '../diagnostics/provenance';

// ---------------------------------------------------------------------------
// Stage vocabulary
// ---------------------------------------------------------------------------

/**
 * Pipeline stages a handler may run in. Closed set: `recover` repairs or
 * reconstructs evidence inside the working subtree; `normalize` rewrites the
 * subtree or emits Profile patches. Any other stage is a type error.
 */
export type HandlerStage = 'recover' | 'normalize';

// ---------------------------------------------------------------------------
// Narrow DOM port
// ---------------------------------------------------------------------------

/**
 * Structural node kinds the narrow port can express. Mirrors the DOM node
 * type union without naming any concrete DOM class.
 */
export type HandlerNodeKind =
	| 'element'
	| 'text'
	| 'cdata-section'
	| 'comment';

/**
 * Structural DOM text/comment node. Adapters snapshot values once; handlers
 * must never observe live collections.
 */
export interface DomTextualNode {
	readonly nodeKind: 'text' | 'cdata-section' | 'comment';
	/** Raw, uncollapsed text. */
	readonly text: string;
}

/**
 * Narrow element view (RFC-4201): the only node shape handlers may accept.
 *
 * - `tagName` is lowercase ASCII, adapter-provided.
 * - `attributes` is a static snapshot of the element's own attribute map.
 *   Security-sensitive screening (dangerous URLs, `on*` handlers) belongs to
 *   the adapter/owner boundary, not the handler.
 * - `childNodes` is a static snapshot; live `HTMLCollection` semantics are
 *   unreachable by construction.
 * - `parent` is the structural parent within the working subtree, `null` at
 *   the subtree root or when detached.
 *
 * This shape is deliberately incompatible with the concrete DOM `Element`
 * (whose `childNodes` is a live `NodeList`), so concrete DOM types cannot be
 * passed where a {@link DomElement} is expected.
 */
export interface DomElement {
	readonly nodeKind: 'element';
	/** Lowercase tag name, adapter-normalized. */
	readonly tagName: string;
	/** Static snapshot of this element's own attributes. */
	readonly attributes: Readonly<Record<string, string>>;
	/** Static child snapshot, in tree order. */
	readonly childNodes: readonly (DomElement | DomTextualNode)[];
	/** Structural parent inside the working subtree; `null` at the root. */
	readonly parent: DomElement | null;
	/** Concatenated descendant text (adapter-computed snapshot). */
	readonly textContent: string;
}

/** Any node a handler can observe inside the working subtree. */
export type DomNode = DomElement | DomTextualNode;

/**
 * Read-write tree operations (RFC-4201): node and tree mutation is only
 * reachable through this injected port, never through concrete DOM classes,
 * global constructors, or host `document` access.
 */
export interface DomAdapter {
	/** Create an element; `tagName` must be lowercase ASCII. */
	createElement(tagName: string): DomElement;
	/** Create a text node carrying `text` verbatim. */
	createTextNode(text: string): DomTextualNode;
	/** Append `child` to `parent`'s children and return it. */
	appendChild(parent: DomElement, child: DomNode): DomNode;
	/**
	 * Insert `child` before `reference` (a current child of `parent`);
	 * `null` appends.
	 */
	insertBefore(parent: DomElement, child: DomNode, reference: DomNode | null): DomNode;
	/** Detach `child` from `parent` and return it. */
	removeChild(parent: DomElement, child: DomNode): DomNode;
	/** Replace `oldChild` with `newChild` within `parent`. */
	replaceChild(parent: DomElement, newChild: DomNode, oldChild: DomNode): DomNode;
	/** Set an attribute. `on*` names and dangerous URL values are rejected by the adapter. */
	setAttribute(element: DomElement, name: string, value: string): void;
	/** Remove an attribute; a no-op when absent. */
	removeAttribute(element: DomElement, name: string): void;
}

// ---------------------------------------------------------------------------
// Params schema (pure data; runtime validation is Story B)
// ---------------------------------------------------------------------------

/** Closed set of param value types a handler may declare. */
export type HandlerParamType = 'string' | 'number' | 'boolean';

/** One declared parameter. */
export interface HandlerParamDefinition {
	readonly type: HandlerParamType;
	/** Whether the parameter must be present; defaults to `false`. */
	readonly required?: boolean;
	/** Human-facing description; never parsed. */
	readonly description?: string;
}

/**
 * The params schema a handler publishes. Pure data: remote rules can only
 * supply values matching this schema — never functions, never implementations.
 */
export type HandlerParamsSchema = Readonly<Record<string, HandlerParamDefinition>>;

/** A validated params value: primitive data only. */
export type HandlerParamsValue = Readonly<Record<string, string | number | boolean>>;

// ---------------------------------------------------------------------------
// Handler context (readonly, injected)
// ---------------------------------------------------------------------------

/**
 * Read-only execution context handed to `applies` and `run`. Everything a
 * handler can touch enters here: the DOM adapter for tree operations, the
 * validated params, and the canonical source URL. No clock, no logger, no
 * network, no storage, no exporter surface exists on this type.
 */
export interface HandlerContext {
	/** Tree read/write operations for the working subtree. */
	readonly adapter: DomAdapter;
	/** Params validated against the handler's published schema (Story B). */
	readonly params: HandlerParamsValue;
	/** Canonical URL of the source document, or `null` when unavailable. */
	readonly sourceUrl: string | null;
}

// ---------------------------------------------------------------------------
// Protection markers
// ---------------------------------------------------------------------------

/**
 * A protection marker scoped to one handler run. Markers are internal-only
 * (RFC-4203): they shield protected content (verbatim code/math text,
 * security-screened subtrees) from later removal steps and are cleared
 * before any value enters a Profile.
 */
export interface HandlerProtectionMarker {
	/** The protected element inside the working subtree. */
	readonly element: DomElement;
	/** Why the element is protected; closed vocabulary. */
	readonly reason: 'verbatim' | 'security';
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

/**
 * Terminal outcome of one `run` invocation. Closed set; `failed` must be
 * accompanied by at least one diagnostic (enforced in Story B).
 */
export type HandlerStatus = 'applied' | 'skipped' | 'failed';

/**
 * A Profile patch produced by a normalize handler. Story A fixes only the
 * envelope shape: node ids referencing Profile content plus plain data.
 * Whether normalize handlers return Profile nodes or DOM annotations is the
 * RFC-4201 open question and stays decidable without breaking this envelope.
 */
export interface HandlerProfilePatch {
	/** Profile node ids this patch contributes or rewrites. */
	readonly nodeIds: readonly string[];
}

/** Structured result of one handler run. */
export interface HandlerResult {
	/** Whether the working subtree (or Profile patch) actually changed. */
	readonly changed: boolean;
	readonly status: HandlerStatus;
	/** Catalog-shaped diagnostics; empty for clean `applied`/`skipped`. */
	readonly diagnostics: readonly DiagnosticRecord[];
	/** Provenance inputs recording where the changes came from. */
	readonly provenance: readonly ProvenanceInput[];
	/** Profile patch; only meaningful for `normalize` handlers. */
	readonly profilePatch?: HandlerProfilePatch;
	/** Protection markers valid only within this run; cleared before Profile. */
	readonly protectedElements?: readonly HandlerProtectionMarker[];
}

// ---------------------------------------------------------------------------
// Handler definition
// ---------------------------------------------------------------------------

/**
 * A published, engine-internal handler capability (RFC-4201).
 *
 * - `applies(node, context)` must be read-only and cheap: no mutation, no
 *   adapter write calls, no traversal beyond the local neighborhood.
 * - `run(node, context)` may mutate only the passed working subtree via
 *   `context.adapter`, or return data in {@link HandlerResult}.
 * - `dependencies` names other handler ids (validated for cycles and unknown
 *   ids by the registry, RFC-4202).
 * - Remote rules reference a handler by `id` + compatible `version` and pass
 *   data matching `paramsSchema`; they can never supply an implementation.
 */
export interface HandlerDefinition {
	/** Stable, unique handler id (`namespace.name`). */
	readonly id: string;
	/** Semantic version of this handler implementation. */
	readonly version: string;
	/** The single stage this handler runs in. */
	readonly stage: HandlerStage;
	/** Published params schema; omitted when the handler takes no params. */
	readonly paramsSchema?: HandlerParamsSchema;
	/** Ids of handlers that must run before this one. */
	readonly dependencies?: readonly string[];
	/**
	 * Read-only, cheap applicability check on one element. Must not mutate
	 * the node, the subtree, or the context.
	 */
	applies(node: DomElement, context: Readonly<HandlerContext>): boolean;
	/**
	 * Execute the handler. Mutates only the passed working subtree (through
	 * `context.adapter`) and/or returns a Profile patch; never throws for
	 * recoverable conditions — report them via `status: 'failed'` plus
	 * diagnostics.
	 */
	run(node: DomElement, context: Readonly<HandlerContext>): HandlerResult;
}
