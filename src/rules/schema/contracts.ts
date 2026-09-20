/**
 * RFC-4301 Story A — declarative RuleDefinition schema contracts.
 *
 * Pure data types only: a rule is data (match axes, declarative selectors,
 * a handler reference with data-only params, priority, exclusions). Rules can
 * never carry functions, expressions, scripts, dynamic imports, or handler
 * implementations — complex transforms stay in published handlers
 * (RFC-4201).
 *
 * Module constraints (mirroring the engineering constraints and the
 * `src/rules/schema/` boundary):
 * - Pure and DOM-free: no imports besides pure type/data contracts, no host
 *   globals, no concrete linkedom/JSDOM/browser classes.
 * - No `any`, no type-escape assertions, no metaprogramming.
 * - No `level` field: ecosystem/platform/site hierarchy is a catalog
 *   organization label (RFC-4301 alternative explicitly rejected as a
 *   runtime concept).
 *
 * Runtime validation/normalization of unknown input lives in `validate.ts`
 * (Story A: constructor with unknown-field rejection). The parser and
 * canonical serializer for serialized rule packages are RFC-4301 Story C and
 * deliberately out of scope. Selector *syntax* checking and handler
 * reference resolution against the registry are RFC-4302.
 */

import type { HandlerParamsValue } from '../../handlers/contracts';

// ---------------------------------------------------------------------------
// URL match axis
// ---------------------------------------------------------------------------

/**
 * Declarative URL match. All conditions are data-only strings; there are no
 * regex literals, no expressions, no functions. Conditions within one
 * UrlMatch combine with AND; arrays of values are OR over their members.
 */
export interface UrlMatch {
	/** Exact hostnames the rule applies to (lowercase, no scheme). */
	readonly hostnames?: readonly string[];
	/** Path prefixes the rule applies to (must start with `/`). */
	readonly pathPrefixes?: readonly string[];
}

// ---------------------------------------------------------------------------
// DOM match axis
// ---------------------------------------------------------------------------

/**
 * Declarative DOM match: structural features of the document that must be
 * present for the rule to apply. Only selector strings — never callbacks,
 * never tree walks. Within one DomMatch, conditions combine with AND.
 */
export interface DomMatch {
	/** Selectors where at least one match must exist in the document. */
	readonly requiredSelectors?: readonly string[];
	/** Selectors where no match may exist in the document. */
	readonly forbiddenSelectors?: readonly string[];
}

/**
 * Combined match axes. `url` and `dom` are independently optional but at
 * least one must be present on a rule (enforced by `validate.ts`); when both
 * are present they combine with AND. There is no `level` axis.
 */
export interface RuleMatch {
	readonly url?: UrlMatch;
	readonly dom?: DomMatch;
}

// ---------------------------------------------------------------------------
// Selectors (declarative data)
// ---------------------------------------------------------------------------

/**
 * Closed set of selector roles a rule may declare. Roles are the only keys
 * accepted; a selector is always a plain string interpreted by the engine's
 * validated CSS/ABP subset (RFC-4302 checks syntax; this schema only checks
 * shape).
 */
export type SelectorRole = 'content' | 'removeExact' | 'removePartial';

/** Selector set keyed by role; every value is a plain string list. */
export type SelectorSet = Readonly<Partial<Record<SelectorRole, readonly string[]>>>;

// ---------------------------------------------------------------------------
// Handler reference
// ---------------------------------------------------------------------------

/**
 * Reference to an engine-published handler (RFC-4201). `id` + `version` only:
 * external rules can reference an already-published handler, never supply or
 * load an implementation. `params` are data validated against the handler's
 * published schema (RFC-4202 registry integration).
 */
export interface RuleHandlerReference {
	/** Handler id in `namespace.name` form. */
	readonly id: string;
	/** Handler version this rule is compatible with. */
	readonly version: string;
	/** Data-only params matching the handler's published params schema. */
	readonly params?: HandlerParamsValue;
}

// ---------------------------------------------------------------------------
// Rule definition
// ---------------------------------------------------------------------------

/**
 * A single declarative rule. Every field is data; the schema is closed —
 * unknown fields are rejected at construction time (`validate.ts`).
 */
export interface RuleDefinition {
	/** Stable, unique rule id in `namespace.name` form. */
	readonly id: string;
	/** Combined URL/DOM match; at least one axis required. */
	readonly match: RuleMatch;
	/** Declarative selectors by role; optional when a handler does the work. */
	readonly selectors?: SelectorSet;
	/** Handler reference; optional when selectors alone express the rule. */
	readonly handler?: RuleHandlerReference;
	/**
	 * Scheduling priority. Higher wins; ties resolve deterministically
	 * (RFC-4302/4303). Finite integer.
	 */
	readonly priority?: number;
	/** Ids of rules that must not run alongside this one. */
	readonly excludes?: readonly string[];
}

// ---------------------------------------------------------------------------
// Closed field sets (single source of truth for constructors and validators)
// ---------------------------------------------------------------------------

export const RULE_DEFINITION_FIELDS: ReadonlySet<string> = new Set([
	'id',
	'match',
	'selectors',
	'handler',
	'priority',
	'excludes'
]);

export const RULE_MATCH_FIELDS: ReadonlySet<string> = new Set(['url', 'dom']);

export const URL_MATCH_FIELDS: ReadonlySet<string> = new Set([
	'hostnames',
	'pathPrefixes'
]);

export const DOM_MATCH_FIELDS: ReadonlySet<string> = new Set([
	'requiredSelectors',
	'forbiddenSelectors'
]);

export const SELECTOR_ROLES: ReadonlySet<string> = new Set([
	'content',
	'removeExact',
	'removePartial'
]);

export const HANDLER_REFERENCE_FIELDS: ReadonlySet<string> = new Set([
	'id',
	'version',
	'params'
]);
