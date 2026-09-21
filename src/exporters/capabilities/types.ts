/**
 * RFC-5201 Story A — Exporter capability descriptor schema.
 *
 * A *capability descriptor* is one stable, machine-checkable entry describing
 * how well one exporter format renders one registered profile behavior:
 * the capability level (`exact` / `approximate` / `unsupported`), the feature
 * granularity of the claim, the declared fallback the format applies, what is
 * lost when the level is below `exact`, and which fixtures pin the claim.
 *
 * Story A ships only the schema, the fail-closed validator and the
 * create/validate registry API. Story B fills in the built-in format matrix
 * (legacy/CommonMark/GFM/Obsidian/HTML/plain) for every behavior; Story C
 * generates documentation and run-time loss summaries from the same data.
 *
 * Module constraints (mirrors `profile/behaviors/types.ts`):
 * - DOM-free, filesystem-free, host-global-free: no imports at all in this
 *   file, so it loads in any environment (browser, Node, Workers) without a
 *   DOM implementation or concrete linkedom/JSDOM classes.
 * - Pure data: descriptors are plain frozen JSON-shaped values, never class
 *   instances or functions, so they serialize, diff and golden-test stably.
 * - No runtime dependency on the behavior registry itself: the closed set of
 *   known behavior ids is *injected* by the caller (Story B passes
 *   `initialBehaviorRegistry.listBehaviorIds()`), keeping the exporter
 *   boundary runtime-import-free of the engine's page-understanding side.
 * - The capability level type is the exact `ExporterCapabilityLevel` from
 *   `../contracts` (RFC-5101 Story A); the fallback strategy type is the
 *   exact `BehaviorFallbackStrategy` from `profile/behaviors/types`
 *   (RFC-3201), both referenced type-only in `registry.ts` and mirrored as
 *   literal tables pinned by compile-time identity checks there.
 * - The matrix format closed set is `CapabilityFormat` from `./formats`
 *   (Story B): the six built-in format families — a forward-looking superset
 *   of the registered `ExportFormat` set, pinned by a compile-time subset
 *   check so the two cannot drift on the registered side.
 */

/**
 * Capability granularity: `behavior` claims cover the whole behavior
 * (one entry per format x behavior), `feature` claims cover one named
 * sub-feature of a behavior (e.g. `feature.table-span`, `feature.math-block`
 * declared on top of a `behavior.*.default` entry).
 */
export type CapabilityGranularity = 'behavior' | 'feature';

/**
 * Declared fallback one format applies when the level is below `exact`.
 * Always required, even for `exact` entries (a format may still restructure
 * natively-supported content); `strategy` reuses the closed RFC-3201 set so
 * capability fallbacks and behavior fallbacks share one vocabulary.
 */
export interface CapabilityFallback {
	/** Closed set: `plain-text`, `html-passthrough` or `omit`. */
	readonly strategy: import('../../profile/behaviors/types').BehaviorFallbackStrategy;
	/** One-sentence human-readable rationale, part of the reviewed contract. */
	readonly summary: string;
}

/**
 * One registry entry. The primary key is (`format`, `behaviorId`); two
 * entries with the same key are rejected. Every field is `readonly` and the
 * registry deep-freezes the whole structure, so a descriptor can never be
 * mutated after registration and concurrent pipeline runs cannot interfere.
 */
export interface CapabilityDescriptor {
	/** Exporter format the claim is made about (closed set, `./formats`). */
	readonly format: import('./formats').CapabilityFormat;
	/** Registered behavior id the claim is made about (closed at runtime). */
	readonly behaviorId: import('../../profile/behaviors/types').BehaviorId;
	/** Capability level: `exact`, `approximate` or `unsupported`. */
	readonly level: import('../contracts').ExporterCapabilityLevel;
	/** Granularity of the claim; see {@link CapabilityGranularity}. */
	readonly granularity: CapabilityGranularity;
	/**
	 * Required, stable feature key (`feature.<kebab-case-name>`) when
	 * `granularity` is `'feature'`; must be absent when it is `'behavior'`.
	 */
	readonly featureKey?: string;
	/** Declared, always-readable fallback the format applies. */
	readonly fallback: CapabilityFallback;
	/**
	 * Non-empty, duplicate-free list of one-line loss descriptions for
	 * `approximate`/`unsupported` entries; must be empty for `exact`.
	 */
	readonly lossDetails: readonly string[];
	/** Non-empty fixture references pinning the claim (repo-relative paths). */
	readonly fixtureRefs: readonly string[];
}

/** Stable issue code for one capability validation failure. */
export type CapabilityIssueCode =
	| 'invalid-descriptor-shape'
	| 'invalid-format'
	| 'invalid-behavior-id-format'
	| 'unknown-behavior-id'
	| 'invalid-capability-level'
	| 'invalid-granularity'
	| 'missing-feature-key'
	| 'forbidden-feature-key'
	| 'invalid-feature-key'
	| 'missing-fallback'
	| 'invalid-fallback-strategy'
	| 'empty-fallback-summary'
	| 'invalid-loss-details'
	| 'empty-loss-details'
	| 'loss-details-on-exact'
	| 'invalid-fixture-refs'
	| 'empty-fixture-refs'
	| 'duplicate-capability-key'
	| 'invalid-known-behavior-ids';

/** One deterministic validation issue; `descriptorKey` is '' when unknown. */
export interface CapabilityRegistryIssue {
	readonly code: CapabilityIssueCode;
	readonly message: string;
	/** `<format>::<behaviorId>` of the offending descriptor, '' if unusable. */
	readonly descriptorKey: string;
}
