/**
 * RFC-4302 Story B — DOM-free linking contracts: published handler registry
 * manifest (pure data) and the statically linked compile unit.
 *
 * The registry manifest is the build-time frozen, serializable projection of
 * the handler registry (RFC-4202 Story C): id, version, stage, published
 * params schema, and dependency ids. It is data only — no functions, no
 * implementations, no URLs — so the rule compiler can link rule handler
 * references against it without instantiating a single handler or touching
 * the DOM, the network, or a dynamic import.
 *
 * The linked unit extends the canonical Story A compile unit with, per rule:
 * parsed selector syntax trees (structured parser, `selector-parser.ts`) for
 * the schema-declared selector roles, and a resolved handler binding
 * (published version, stage, params validated against the handler's
 * published schema).
 *
 * Module constraints:
 * - Pure and DOM-free: type/data imports only, no host globals, no concrete
 *   DOM classes, no `fetch`, no dynamic imports.
 * - No `any`, no type-escape assertions, no metaprogramming.
 * - Every accepted result is deeply frozen plain data.
 */

import type { HandlerParamsSchema, HandlerParamsValue, HandlerStage } from '../../handlers/contracts';
import type { HandlerValidationError } from '../../handlers/validation';
import type { RuleDefinition } from '../schema/contracts';
import type { EngineRange } from '../schema/package-contracts';
import type { CompileError } from './contracts';
import type { ParsedSelectorList, SelectorParseError } from './selector-parser';

// ---------------------------------------------------------------------------
// Handler registry manifest (published pure data)
// ---------------------------------------------------------------------------

/** Closed field set of one manifest handler entry. */
export const HANDLER_MANIFEST_ENTRY_FIELDS: ReadonlySet<string> = new Set([
	'id',
	'version',
	'stage',
	'paramsSchema',
	'dependencies'
]);

/** Closed field set of the registry manifest envelope. */
export const REGISTRY_MANIFEST_FIELDS: ReadonlySet<string> = new Set(['handlers']);

/**
 * One published handler in the registry manifest. Mirrors the data half of
 * `HandlerDefinition` (RFC-4201): `applies`/`run` implementations never
 * enter the manifest.
 */
export interface HandlerManifestEntry {
	/** Stable handler id (`namespace.name`). */
	readonly id: string;
	/** Published semantic version (no build metadata). */
	readonly version: string;
	/** The single stage this handler runs in. */
	readonly stage?: HandlerStage;
	/** Published params schema; omitted when the handler takes no params. */
	readonly paramsSchema?: HandlerParamsSchema;
	/** Ids of handlers that must run before this one (all must be published). */
	readonly dependencies?: readonly string[];
}

/** A published handler registry manifest: pure data, frozen at build time. */
export interface HandlerRegistryManifest {
	/**
	 * Published handlers sorted by id in code-unit order, making the
	 * manifest — and any hash over it — independent of registration order.
	 */
	readonly handlers: readonly HandlerManifestEntry[];
}

// ---------------------------------------------------------------------------
// Registry manifest errors (frozen data)
// ---------------------------------------------------------------------------

/** Why a registry manifest was rejected. */
export type RegistryManifestReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'missing-handlers'
	| 'not-a-list'
	| 'empty-id'
	| 'invalid-id-format'
	| 'not-a-string'
	| 'not-semver'
	| 'unknown-stage'
	| 'invalid-params-schema'
	| 'not-a-string-list'
	| 'duplicate-handler-id'
	| 'unknown-handler-dependency'
	| 'dependency-cycle';

/** One frozen registry-manifest error. */
export interface RegistryManifestError {
	readonly reason: RegistryManifestReason;
	readonly field?: string;
	readonly index?: number;
	readonly id?: string;
	readonly cause?: HandlerValidationError;
	/**
	 * Normalized dependency cycle (RFC-4202): rotated so its
	 * lexicographically smallest handler id comes first, closed with a
	 * repeat of the first id. Present only for `dependency-cycle`.
	 */
	readonly cycle?: readonly string[];
}

/** Discriminated registry-manifest constructor result. */
export type RegistryManifestResult =
	| { readonly ok: true; readonly value: HandlerRegistryManifest }
	| { readonly ok: false; readonly error: RegistryManifestError };

// ---------------------------------------------------------------------------
// Linked unit
// ---------------------------------------------------------------------------

/** Selector-bearing fields of a rule, in the fixed link-traversal order. */
export type LinkedSelectorField =
	| 'content'
	| 'removeExact'
	| 'removePartial'
	| 'match.dom.requiredSelectors'
	| 'match.dom.forbiddenSelectors';

/**
 * Parsed selector lists for one rule, keyed by the schema-declared field.
 * Order inside each list is the declared order (semantic).
 */
export type LinkedRuleSelectors = Readonly<
	Partial<Record<LinkedSelectorField, readonly ParsedSelectorList[]>>
>;

/** A rule's handler reference resolved against the registry manifest. */
export interface LinkedHandlerBinding {
	/** Referenced handler id (`namespace.name`). */
	readonly handlerId: string;
	/** Version published in the registry manifest (not the rule's declared one). */
	readonly handlerVersion: string;
	/** Stage the published handler runs in, when declared in the manifest. */
	readonly stage: HandlerStage | undefined;
	/** Params validated against the handler's published params schema. */
	readonly params: HandlerParamsValue;
}

/** One rule in the linked unit: the canonical entry plus link-time data. */
export interface LinkedRuleEntry {
	/** Canonical validated rule (unchanged by linking). */
	readonly rule: RuleDefinition;
	/** Per-rule content hash inherited from the compile unit. */
	readonly hash: string;
	/** Parsed selector syntax trees for every declared selector field. */
	readonly selectors: LinkedRuleSelectors;
	/** Resolved handler binding; omitted for selector-only rules. */
	readonly handler?: LinkedHandlerBinding;
}

/**
 * Statically linked compile unit: the Story A canonical unit plus per-rule
 * selector ASTs and handler bindings. Linking adds no rule semantics, so the
 * canonical `hash` is inherited verbatim from the compile unit.
 */
export interface LinkedCompileUnit {
	readonly compilerAbi: number;
	readonly engineAbi: number;
	readonly packageId: string;
	readonly packageVersion: string;
	readonly engineRange: EngineRange;
	/** Canonical content hash of the underlying compile unit. */
	readonly hash: string;
	/** Registry manifest version stamps the link was resolved against. */
	readonly registry: readonly string[];
	/** Rules in canonical id order (inherited from the compile unit). */
	readonly linkedRules: readonly LinkedRuleEntry[];
}

// ---------------------------------------------------------------------------
// Link errors (frozen data; the linker never throws)
// ---------------------------------------------------------------------------

/** Why linking was rejected. */
export type LinkReason =
	| 'abi-mismatch'
	| 'package-rejected'
	| 'registry-rejected'
	| 'invalid-selector'
	| 'invalid-handler-version'
	| 'unknown-handler'
	| 'handler-version-incompatible'
	| 'handler-params-rejected';

/** One frozen linking error. */
export interface LinkError {
	readonly reason: LinkReason;
	readonly field?: string;
	readonly index?: number;
	readonly id?: string;
	readonly cause?: CompileError | RegistryManifestError | SelectorParseError | HandlerValidationError;
}

/** Discriminated link result. */
export type LinkResult =
	| { readonly ok: true; readonly value: LinkedCompileUnit }
	| { readonly ok: false; error: LinkError };
