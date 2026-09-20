/**
 * RFC-4301 Story C — parser: unknown external input to typed, validated,
 * frozen rule/package values.
 *
 * The parser is the single entry point for external rule data: it accepts
 * `unknown` (a JSON string from a rule file, or an already-decoded object)
 * and runs it through the Story A/B validators. Hostile input — malformed
 * JSON, non-object JSON, `__proto__`/prototype-pollution keys, unknown
 * fields, functions, regexes, symbols — is rejected as plain frozen error
 * data; nothing is evaluated, fetched, or imported while inspecting it.
 *
 * Round-trip guarantee: for any accepted input, `parseRule` →
 * `serializeRuleDefinition` is stable, so parsing the canonical form again
 * (it is valid JSON with only declared fields) yields a value whose
 * serialization is byte-identical. Combined with `hashRuleDefinition`, two
 * semantically equal inputs produce the same hash.
 *
 * Out of scope (RFC-4302): selector syntax validation, handler registry
 * resolution, cross-file consistency, package-content hash verification
 * against actual files.
 *
 * Module constraints:
 * - Pure and DOM-free; imports only from this schema's pure modules.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports, no host globals.
 * - Total: never throws; all results are discriminated frozen data.
 */

import { createRuleDefinition } from './validate';
import type { RuleDefinition } from './contracts';
import type { RuleSchemaError } from './validate';
import { createPackageManifest } from './package-validate';
import type { RulePackageManifest } from './package-contracts';
import type { PackageManifestError } from './package-validate';

// ---------------------------------------------------------------------------
// Error kinds specific to parsing (JSON envelope handling)
// ---------------------------------------------------------------------------

/** Why parser input was rejected before/while reaching the validators. */
export type RuleParseReason = 'json-parse-error';

export interface RuleParseError {
	readonly reason: RuleParseReason;
	readonly detail?: string;
}

export type ParseRuleResult =
	| { readonly ok: true; readonly value: RuleDefinition }
	| { readonly ok: false; readonly error: RuleParseError | RuleSchemaError };

export type ParseManifestResult =
	| { readonly ok: true; readonly value: RulePackageManifest }
	| { readonly ok: false; readonly error: RuleParseError | PackageManifestError };

// ---------------------------------------------------------------------------
// JSON decoding (hostile-input safe)
// ---------------------------------------------------------------------------

/**
 * Decode parser input. A string is treated as a JSON document (JSON must be
 * strict: no trailing commas, no comments, no `undefined`); any other value
 * is passed through structurally for the validators to inspect. Prototype
 * pollution is structurally impossible downstream: `JSON.parse` produces
 * own properties only, and the validators reject every key outside the
 * closed field sets (so a literal `"__proto__"` key is an `undeclared-field`).
 */
function decodeInput(input: unknown): { ok: true; value: unknown } | { ok: false; error: RuleParseError } {
	if (typeof input !== 'string') {
		return { ok: true, value: input };
	}
	try {
		return { ok: true, value: JSON.parse(input) as unknown };
	} catch {
		return {
			ok: false,
			error: Object.freeze({
				reason: 'json-parse-error',
				detail: 'input string is not valid JSON'
			})
		};
	}
}

// ---------------------------------------------------------------------------
// Public parser API
// ---------------------------------------------------------------------------

/**
 * Parse unknown external input into a frozen, validated
 * {@link RuleDefinition}. Accepts either a JSON string (rule file contents)
 * or an already-decoded object; rejects everything else with frozen error
 * data. Never throws.
 */
export function parseRule(input: unknown): ParseRuleResult {
	const decoded = decodeInput(input);
	if (!decoded.ok) return decoded;
	const result = createRuleDefinition(decoded.value);
	return result;
}

/**
 * Parse unknown external input into a frozen, validated
 * {@link RulePackageManifest}. Accepts either a JSON string (manifest file
 * contents) or an already-decoded object; rejects everything else with
 * frozen error data. Never throws.
 */
export function parseManifest(input: unknown): ParseManifestResult {
	const decoded = decodeInput(input);
	if (!decoded.ok) return decoded;
	const result = createPackageManifest(decoded.value);
	return result;
}
