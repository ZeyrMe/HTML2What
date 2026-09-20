/**
 * RFC-4302 Story A — DOM-free rule-compiler contracts: canonical compile
 * unit shape and ABI version constants.
 *
 * The compile unit is the *only* artifact the compiler emits: a sorted,
 * frozen, data-only projection of one parsed rule package plus ABI version
 * stamps and a deterministic content hash. Selector/handler *linking*
 * (Story B) and conflict/override graphs (Story C) are deliberately out of
 * scope — Story A only normalizes the rule set, so a compiled unit contains
 * no instantiated handlers, no resolved selectors, and no original
 * packaging fields beyond what the engine needs at load time.
 *
 * Module constraints (mirroring `src/rules/schema/` and the engineering
 * constraints):
 * - Pure and DOM-free: imports are type/data contracts only, no host
 *   globals, no concrete linkedom/JSDOM/browser classes, no `fetch`.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports.
 * - Every accepted result is deeply frozen plain data.
 */

import type { EngineRange } from '../schema/package-contracts';
import type { RuleDefinition } from '../schema/contracts';
import type { PackageManifestError } from '../schema/package-validate';
import type { RuleSchemaError } from '../schema/validate';

// ---------------------------------------------------------------------------
// ABI versions
// ---------------------------------------------------------------------------

/**
 * Compiler ABI version. Bumped whenever the compile-unit *structure* or the
 * canonical hashing strategy changes in a way that makes old and new hashes
 * or unit layouts incomparable. Consumers compare this stamp against the
 * version their loader understands before trusting a unit.
 */
export const COMPILER_ABI_VERSION = 1;

/**
 * Engine ABI version the compiler targets. Recorded in every compile unit
 * so the runtime can reject units compiled for an incompatible engine rule
 * interface before attempting to load them. Engine-side compatibility
 * resolution semantics belong to RFC-4302 Story B / RFC-4303.
 */
export const ENGINE_ABI_VERSION = 1;

// ---------------------------------------------------------------------------
// Compile unit
// ---------------------------------------------------------------------------

/**
 * One rule in canonical position inside a compile unit: the validated rule
 * plus its individual content hash (`sha256-<64 hex>`, computed over the
 * rule's canonical serialization via `schema/canonical.ts`).
 */
export interface CompiledRuleEntry {
	readonly rule: RuleDefinition;
	readonly hash: string;
}

/**
 * Canonical compile unit: the sorted, hash-stamped projection of one rule
 * package. `rules` is ordered by rule id in code-unit (lexicographic byte)
 * order, making the unit — and therefore its `hash` — independent of the
 * order rules appear in the package files. Within a single rule, array
 * order stays declared order (it is semantic; see `schema/canonical.ts`).
 * The unit carries no packaging metadata (files list, package content
 * hash) — only what the engine loader consumes.
 */
export interface RuleCompileUnit {
	/** Compiler ABI that produced this unit (see {@link COMPILER_ABI_VERSION}). */
	readonly compilerAbi: number;
	/** Engine ABI the unit targets (see {@link ENGINE_ABI_VERSION}). */
	readonly engineAbi: number;
	/** Package id (`namespace.name`). */
	readonly packageId: string;
	/** Package semantic version. */
	readonly packageVersion: string;
	/** Declared engine compatibility range. */
	readonly engineRange: EngineRange;
	/** Rules sorted by id, code-unit order. */
	readonly rules: readonly CompiledRuleEntry[];
	/**
	 * Deterministic content hash over the canonical unit document:
	 * `sha256-<64 lowercase hex>`.
	 */
	readonly hash: string;
}

// ---------------------------------------------------------------------------
// Errors (pure frozen data; the compiler never throws)
// ---------------------------------------------------------------------------

/** Why compilation was rejected. */
export type CompileReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'missing-manifest'
	| 'missing-rules'
	| 'not-a-list'
	| 'manifest-rejected'
	| 'rule-rejected'
	| 'duplicate-rule-id';

/**
 * One frozen compilation error. Structural rejections carry the nested
 * schema error verbatim (`cause`) plus the offending rule `index` when
 * known; duplicate ids name the duplicated `id` and the earlier index.
 */
export interface CompileError {
	readonly reason: CompileReason;
	readonly field?: string;
	readonly index?: number;
	readonly id?: string;
	readonly cause?: PackageManifestError | RuleSchemaError;
}

/** Discriminated compile result. */
export type CompileResult =
	| { readonly ok: true; readonly value: RuleCompileUnit }
	| { readonly ok: false; readonly error: CompileError };

/** Closed field set of the compiler input envelope. */
export const COMPILE_PACKAGE_FIELDS: ReadonlySet<string> = new Set([
	'manifest',
	'rules'
]);
