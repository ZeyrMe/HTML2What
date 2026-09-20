/**
 * RFC-3201 Story A — Profile behavior descriptor schema.
 *
 * A *behavior* is one stable, machine-checkable entry describing how a single
 * Profile kind behaves across the pipeline: which source evidence produces it,
 * which fields it may carry, how it projects to HTML and to the Profile AST,
 * how exporters must degrade it (fallback), and which fixtures pin it down.
 *
 * Story A delivers only the schema plus the minimal `text`, `paragraph` and
 * `heading` entries (see `registry.ts`). Story B adds the full initial kind
 * coverage and a stable, diffable behavior-matrix projection; Story C adds the
 * cross-module CI gate.
 *
 * Module constraints (inherited from `src/profile/nodes.ts`):
 * - DOM-free: no imports at all in this file, so it can be loaded in any
 *   environment without a DOM implementation.
 * - Pure data: descriptors are plain frozen JSON-shaped values, never class
 *   instances, so they serialize, diff and golden-test stably.
 * - No dependency on handlers, rules, canonicalizers, exporters or the
 *   network; the registry is a contract, not an implementation.
 */

/**
 * Stable behavior identity. Must be globally unique across the registry and
 * follow the wire format `behavior.<kind>.<name>` (lowercase kebab-case
 * `name`), e.g. `behavior.text.default`. Ids are never reused; a retired
 * behavior keeps its id in the migration record (Story C), so the format is
 * validated at runtime, not only by the type system.
 */
export type BehaviorId = string;

/**
 * Input evidence: which source-document signals justify minting this
 * behavior's node. Evidence strings are stable, human-readable codes decided
 * by the schema review (e.g. `element:p`, `text-run`), never free-form DOM
 * data — descriptors are reviewed data, not scraped data.
 */
export interface BehaviorInputEvidence {
	/**
	 * Non-empty, duplicate-free list of evidence codes. Order follows
	 * declaration order and is part of the stable descriptor data.
	 */
	readonly evidence: readonly string[];
}

/**
 * How the behavior projects to the HTML side of the pipeline. Story A keeps
 * this a declarative summary plus optional tag hints; richer structural
 * projection rules belong to Story B along with the full kind coverage.
 */
export interface BehaviorHtmlProjection {
	/** Stable HTML elements this behavior maps to/from, e.g. `p`, `h1`–`h6`. */
	readonly elements: readonly string[];
	/** One-sentence human-readable summary, part of the reviewed contract. */
	readonly summary: string;
}

/**
 * How the behavior projects to the Profile AST. The concrete node kind is the
 * descriptor's `profileKind`; this records the shape contract beyond it.
 */
export interface BehaviorAstProjection {
	/** Node roles this behavior occupies in the AST, e.g. `inline-leaf`. */
	readonly roles: readonly string[];
	/** One-sentence human-readable summary, part of the reviewed contract. */
	readonly summary: string;
}

/**
 * Defined exporter degradation when an exporter cannot render the behavior
 * natively (RFC-3203 owns the full sanitization rules; this is the declared
 * intent). The set is closed: `plain-text` (collapse to text content),
 * `html-passthrough` (emit the preserved HTML projection) and `omit`
 * (drop the node; reserved for degenerate cases).
 */
export type BehaviorFallbackStrategy = 'plain-text' | 'html-passthrough' | 'omit';

/** Declared fallback contract for one behavior. */
export interface BehaviorFallback {
	readonly strategy: BehaviorFallbackStrategy;
	/** One-sentence human-readable rationale, part of the reviewed contract. */
	readonly summary: string;
}

/**
 * Fixture references pinning the behavior: paths relative to the repository
 * root (e.g. `tests/fixtures/headings--permalink-title-match.html`). Story C
 * gates that every referenced fixture exists; the registry itself only
 * validates the shape so it stays pure data with no filesystem access.
 */
export type BehaviorFixtureRef = string;

/**
 * One registry entry. Every field is `readonly` and the registry deep-freezes
 * the whole structure, so a descriptor can never be mutated after
 * registration and two concurrent pipeline runs cannot interfere.
 */
export interface BehaviorDescriptor {
	/** Stable unique id matching the `behavior.<kind>.<name>` format. */
	readonly id: BehaviorId;
	/** Which closed-set Profile node kind this behavior produces. */
	readonly profileKind: import('../nodes').ProfileNodeKind;
	/** Non-empty input evidence justifying the behavior. */
	readonly inputEvidence: BehaviorInputEvidence;
	/**
	 * Non-empty list of Profile fields (beyond the shared `kind`/`id`) this
	 * behavior may set, in sorted order; handlers cannot produce undeclared
	 * fields.
	 */
	readonly allowedFields: readonly string[];
	/** HTML-side projection contract. */
	readonly htmlProjection: BehaviorHtmlProjection;
	/** AST-side projection contract. */
	readonly astProjection: BehaviorAstProjection;
	/** Declared, always-valid exporter fallback. */
	readonly fallback: BehaviorFallback;
	/** Non-empty fixture references pinning the behavior. */
	readonly fixtureRefs: readonly BehaviorFixtureRef[];
}

/** Closed set of registry validation issue codes (stable, golden-testable). */
export type BehaviorRegistryIssueCode =
	| 'invalid-behavior-id'
	| 'id-kind-mismatch'
	| 'invalid-profile-kind'
	| 'empty-input-evidence'
	| 'invalid-evidence-entry'
	| 'duplicate-evidence'
	| 'empty-allowed-fields'
	| 'invalid-field-name'
	| 'unsorted-allowed-fields'
	| 'duplicate-allowed-field'
	| 'empty-html-projection'
	| 'invalid-html-projection-element'
	| 'empty-ast-projection'
	| 'invalid-ast-projection-role'
	| 'invalid-fallback-strategy'
	| 'empty-fallback-summary'
	| 'empty-fixture-refs'
	| 'invalid-fixture-ref'
	| 'duplicate-fixture-ref'
	| 'duplicate-behavior-id'
	| 'duplicate-profile-kind';

/** One typed registry issue, following the validator module's issue shape. */
export interface BehaviorRegistryIssue {
	readonly code: BehaviorRegistryIssueCode;
	/** Human-readable detail; deterministic for a given input. */
	readonly message: string;
	/**
	 * Id of the offending descriptor (empty for cross-descriptor issues like
	 * duplicates, where the offending ids are named in `message`).
	 */
	readonly behaviorId: string;
}
