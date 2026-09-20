/**
 * RFC-4302 Story A — total rule-package compiler: parsed package to a
 * canonical, sorted, deeply frozen compile unit with a deterministic
 * content hash.
 *
 * The compiler is the *only* place where declarative rule data crosses
 * into the engine, so it trusts nothing: even values already typed as
 * `RuleDefinition`/`RulePackageManifest` are structurally re-validated
 * through the RFC-4301 constructors (`createRuleDefinition`,
 * `createPackageManifest`). That rejects unknown fields, non-data values
 * (functions, regexes, symbols), and anything else that is not plain
 * frozen data — independently of what the caller claims the types are.
 *
 * Ordering strategy (byte-stable and explainable):
 * - The rule *set* order in the package files is not semantic: the unit
 *   sorts rules by id in code-unit (UTF-16 lexicographic) order. Two
 *   packages differing only in rule order compile to byte-identical
 *   units and therefore identical hashes.
 * - Inside one rule, array order is semantic (selector application
 *   order, exclusion lists) and is preserved exactly as the canonical
 *   serializer (`schema/canonical.ts`) emits it.
 * - The unit document is serialized with a fixed field order and hashed
 *   with SHA-256 over that document only — never over raw input bytes.
 *
 * Out of scope (Story B): selector syntax validation, handler registry
 * linking, version/params checks. Out of scope (Story C): duplicate-id
 * *tolerance* via intentional override, exclusion cycles, conflict
 * graphs — here a duplicate id is a plain fatal error, never a silent
 * "last one wins".
 *
 * Module constraints:
 * - Pure and DOM-free; imports only from `src/rules/schema` pure modules
 *   and this directory's contracts. No host globals, no dynamic imports,
 *   no network, no handler/DOM instantiation, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: never throws; every result is frozen plain data.
 */

import { createRuleDefinition } from '../schema/validate';
import type { RuleDefinition } from '../schema/contracts';
import { createPackageManifest } from '../schema/package-validate';
import type { RulePackageManifest } from '../schema/package-contracts';
import {
	hashRuleDefinition,
	serializeRuleDefinition
} from '../schema/canonical';
import { sha256Hex } from '../schema/hash';
import {
	COMPILER_ABI_VERSION,
	COMPILE_PACKAGE_FIELDS,
	ENGINE_ABI_VERSION
} from './contracts';
import type {
	CompiledRuleEntry,
	CompileError,
	CompileResult,
	RuleCompileUnit
} from './contracts';

// ---------------------------------------------------------------------------
// Error helper
// ---------------------------------------------------------------------------

function fail(
	reason: CompileError['reason'],
	extra?: {
		field?: string;
		index?: number;
		id?: string;
		cause?: CompileError['cause'];
	}
): { ok: false; error: CompileError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(extra !== undefined && extra.field !== undefined ? { field: extra.field } : {}),
			...(extra !== undefined && extra.index !== undefined ? { index: extra.index } : {}),
			...(extra !== undefined && extra.id !== undefined ? { id: extra.id } : {}),
			...(extra !== undefined && extra.cause !== undefined ? { cause: extra.cause } : {})
		})
	};
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Canonical unit document (hash input)
// ---------------------------------------------------------------------------

/**
 * Serialize the compile unit into its canonical hash document. Field order
 * is fixed (ABI stamps, package identity, engine range, then rules in
 * sorted order); each rule is embedded via its canonical serialization so
 * the document inherits the byte-stable guarantees of
 * `schema/canonical.ts`. The version prefix makes units produced by
 * different compiler ABI versions hash differently even for identical
 * rule content.
 */
function serializeCompileUnit(
	manifest: RulePackageManifest,
	rules: readonly CompiledRuleEntry[]
): string {
	const comparators = manifest.engineRange.comparators
		.map((comparator) => `${comparator.op}${comparator.version}`)
		.join(' ');
	const parts: string[] = [
		`"compilerAbi":${String(COMPILER_ABI_VERSION)}`,
		`"engineAbi":${String(ENGINE_ABI_VERSION)}`,
		`"packageId":${JSON.stringify(manifest.id)}`,
		`"packageVersion":${JSON.stringify(manifest.version)}`,
		`"engineRange":${JSON.stringify(comparators)}`,
		`"rules":[${rules.map((entry) => serializeRuleDefinition(entry.rule)).join(',')}]`
	];
	return `{${parts.join(',')}}`;
}

// ---------------------------------------------------------------------------
// Compiler
// ---------------------------------------------------------------------------

/**
 * Compile a parsed rule package into a canonical {@link RuleCompileUnit}.
 *
 * `input` is an envelope `{ manifest, rules }` where `manifest` is anything
 * `parseManifest`/`createPackageManifest` accepts and `rules` is a list of
 * anything `parseRule`/`createRuleDefinition` accepts. Both are
 * structurally re-validated here — unknown envelope fields, non-data
 * values, invalid rules/manifests, and duplicate rule ids are rejected as
 * frozen error data. Never throws, never instantiates handlers, never
 * touches the DOM or the network.
 */
export function compileRulePackage(input: unknown): CompileResult {
	try {
		return compileRulePackageUnchecked(input);
	} catch {
		// Unreachable for data inputs; the compiler boundary stays total.
		return fail('not-an-object');
	}
}

function compileRulePackageUnchecked(input: unknown): CompileResult {
	const record = asRecord(input);
	if (record === undefined) {
		return fail('not-an-object');
	}
	for (const key of Object.keys(record)) {
		if (!COMPILE_PACKAGE_FIELDS.has(key)) {
			return fail('undeclared-field', { field: key });
		}
	}

	// Manifest: re-validate from unknown — the compiler trusts no types.
	const rawManifest: unknown = record['manifest'];
	if (rawManifest === undefined) {
		return fail('missing-manifest', { field: 'manifest' });
	}
	const manifestResult = createPackageManifest(rawManifest);
	if (!manifestResult.ok) {
		return fail('manifest-rejected', {
			field: 'manifest',
			cause: manifestResult.error
		});
	}
	const manifest = manifestResult.value;

	// Rules: must be a list; each entry re-validated from unknown.
	const rawRules: unknown = record['rules'];
	if (rawRules === undefined) {
		return fail('missing-rules', { field: 'rules' });
	}
	if (!Array.isArray(rawRules)) {
		return fail('not-a-list', { field: 'rules' });
	}

	const entries: CompiledRuleEntry[] = [];
	const seen = new Map<string, number>();
	for (let i = 0; i < rawRules.length; i++) {
		const ruleResult = createRuleDefinition(rawRules[i]);
		if (!ruleResult.ok) {
			return fail('rule-rejected', {
				field: `rules[${i}]`,
				index: i,
				cause: ruleResult.error
			});
		}
		const rule: RuleDefinition = ruleResult.value;
		const earlierIndex = seen.get(rule.id);
		if (earlierIndex !== undefined) {
			// Duplicate ids are an explicit fatal error (Story C may add
			// intentional override later; silent last-wins is never allowed).
			return fail('duplicate-rule-id', {
				field: `rules[${i}].id`,
				index: i,
				id: rule.id
			});
		}
		seen.set(rule.id, i);
		entries.push(
			Object.freeze({
				rule,
				hash: hashRuleDefinition(rule)
			})
		);
	}

	// Canonical rule order: id in code-unit order. Array order *inside* a
	// rule is semantic and untouched.
	entries.sort((a, b) => (a.rule.id < b.rule.id ? -1 : a.rule.id > b.rule.id ? 1 : 0));

	const unit: RuleCompileUnit = Object.freeze({
		compilerAbi: COMPILER_ABI_VERSION,
		engineAbi: ENGINE_ABI_VERSION,
		packageId: manifest.id,
		packageVersion: manifest.version,
		engineRange: manifest.engineRange,
		rules: Object.freeze(entries),
		hash: `sha256-${sha256Hex(serializeCompileUnit(manifest, entries))}`
	});
	return { ok: true, value: unit };
}
