/**
 * RFC-4302 Story C — DOM-free conflict/override graph contracts.
 *
 * Story C adds the last static validation stage on top of the Story A
 * canonical compile unit and the Story B linked unit: the conflict and
 * override graph over the rule set. It detects, deterministically and
 * without any runtime input:
 * - duplicate rule ids (fatal; upstream compilation already rejects them,
 *   so a duplicate surviving to this stage can only mean hostile or
 *   corrupted input — the fatal classification is kept explicit);
 * - exclusion graph errors (fatal): targets that do not exist and cycles
 *   (self-exclusion included);
 * - known conflicts (warning): two rules with competing roles whose match
 *   axes can overlap for some document and where neither side declares an
 *   explicit exclusion — the implicit "last one wins" behavior RFC-4302
 *   explicitly rejects is reported here instead of being silently applied;
 * - unreachable rules (warning): a rule excluded by a strictly
 *   higher-priority rule whose match subsumes it can never run;
 * - intentional overrides (audit-level): every well-formed, acyclic
 *   `excludes` edge is reported as an explicit, declared override. The
 *   declaration lives in the rule data (`RuleDefinition.excludes`), never
 *   in position or ordering — there is no implicit precedence.
 *
 * Module constraints:
 * - Pure and DOM-free: type/data imports only, no host globals, no
 *   concrete DOM classes, no `fetch`, no dynamic imports, no handler or
 *   DOM instantiation, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Every accepted result is deeply frozen plain data.
 */

import type { CompileError } from "./contracts";
import type { LinkError } from "./linking-contracts";

// ---------------------------------------------------------------------------
// Severity
// ---------------------------------------------------------------------------

/**
 * Conflict severity levels.
 * - `fatal`: the rule set must not be loaded (graph is broken or the data
 *   is hostile).
 * - `warning`: the rule set loads, but a rule is provably dead or two
 *   rules race without an explicit resolution.
 * - `intentional-override`: an explicitly declared override; audit-level
 *   information, never an error.
 */
export type ConflictSeverity = "fatal" | "warning" | "intentional-override";

// ---------------------------------------------------------------------------
// Diagnostics (frozen data)
// ---------------------------------------------------------------------------

/**
 * Why a conflict diagnostic exists, in the fixed stable-sort rank order.
 * The numeric position of each reason in this tuple is the tie-breaker for
 * diagnostics that share a primary rule id.
 */
export const CONFLICT_REASON_ORDER: readonly [
	"duplicate-rule-id",
	"exclusion-cycle",
	"unknown-exclude-target",
	"known-conflict",
	"unreachable-rule",
	"intentional-override",
] = [
	"duplicate-rule-id",
	"exclusion-cycle",
	"unknown-exclude-target",
	"known-conflict",
	"unreachable-rule",
	"intentional-override",
];

/** Conflict detection kinds. */
export type ConflictReason = (typeof CONFLICT_REASON_ORDER)[number];

/**
 * One frozen conflict diagnostic. `ruleId` is the primary rule; pairwise
 * diagnostics carry the other rule in `targetId`; `exclusion-cycle` carries
 * the normalized cycle (rotated so its lexicographically smallest id comes
 * first, edges following the exclusion direction).
 */
export interface ConflictDiagnostic {
	readonly severity: ConflictSeverity;
	readonly reason: ConflictReason;
	readonly ruleId: string;
	readonly targetId?: string;
	readonly cycle?: readonly string[];
}

/**
 * Frozen conflict report: all diagnostics in a total, input-order-independent
 * order (primary rule id in code-unit order, then reason rank, then target
 * id, then cycle). `ok` is true iff no fatal diagnostic was emitted.
 */
export interface ConflictReport {
	readonly ok: boolean;
	readonly fatalCount: number;
	readonly warningCount: number;
	readonly overrideCount: number;
	readonly diagnostics: readonly ConflictDiagnostic[];
}

// ---------------------------------------------------------------------------
// Input errors (frozen data; the analyzer never throws)
// ---------------------------------------------------------------------------

/** Why a conflict-analysis input was rejected. */
export type ConflictInputReason =
	| "not-an-object"
	| "undeclared-field"
	| "missing-rules"
	| "not-a-list"
	| "abi-mismatch"
	| "invalid-rule-entry"
	| "rule-rejected";

/** One frozen conflict-input error. */
export interface ConflictInputError {
	readonly reason: ConflictInputReason;
	readonly field?: string;
	readonly index?: number;
	readonly id?: string;
	readonly cause?: CompileError | LinkError;
}

/** Discriminated conflict-analysis result. */
export type ConflictResult =
	| { readonly ok: true; readonly value: ConflictReport }
	| { readonly ok: false; readonly error: ConflictInputError };

// ---------------------------------------------------------------------------
// Closed field sets (single source of truth for input validation)
// ---------------------------------------------------------------------------

/**
 * Fields shared by {@link RuleCompileUnit} and {@link LinkedCompileUnit} that
 * the analyzer reads or must at least tolerate. `rules` is the Story A rule
 * list; `linkedRules`/`registry` are the Story B additions.
 */
export const UNIT_BASE_FIELDS: ReadonlySet<string> = new Set([
	"compilerAbi",
	"engineAbi",
	"packageId",
	"packageVersion",
	"engineRange",
	"rules",
	"hash",
]);

/** Story A compile-unit entry fields. */
export const COMPILED_RULE_ENTRY_FIELDS: ReadonlySet<string> = new Set([
	"rule",
	"hash",
]);

/** Story B linked-unit entry fields (superset of the Story A entry). */
export const LINKED_RULE_ENTRY_FIELDS: ReadonlySet<string> = new Set([
	"rule",
	"hash",
	"selectors",
	"handler",
]);
