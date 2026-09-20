/**
 * RFC-4301 Story C — canonical serialization and deterministic hash for
 * rules and rule-package manifests.
 *
 * The canonical form is a compact single-line JSON document emitted with a
 * *fixed field order* (identical to the declaration order in
 * `contracts.ts` / `package-contracts.ts`), *stable nested order*, and a
 * *stable array strategy*:
 *
 * - Object fields are always emitted in the fixed order below, regardless of
 *   the key insertion order of the input object. Two inputs that differ only
 *   in key order are the same semantic value and therefore serialize (and
 *   hash) identically.
 * - `handler.params` is the only free-form record; its keys are emitted in
 *   lexicographic (code-unit) order so params-key order is not semantic.
 * - Arrays are emitted in *declared order*: array order is part of the rule
 *   semantics (selector application order, exclusion list, package file
 *   order, comparator order). Reordering an array changes the hash — this is
 *   the documented contract, not an accident.
 * - Absent optional fields are omitted, never emitted as `null`.
 *
 * Hash boundary contract: the hash is computed exclusively over the
 * *canonical serialization* produced here — never over raw input bytes.
 * `hashRuleDefinition` / `hashPackageManifest` return
 * `sha256-<64 lowercase hex>`, matching the integrity-string format reserved
 * by the Story B manifest contract. Verifying a manifest's declared `hash`
 * against actual package file contents is host-side tooling (external
 * package signing is an open question in RFC-4301); this module only hashes
 * the canonical form of a single already-validated value.
 *
 * Selector *syntax* checking and handler reference resolution against the
 * registry remain RFC-4302 and are out of scope.
 *
 * Module constraints:
 * - Pure and DOM-free; imports only from this schema's pure modules.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports, no host globals. String escaping uses `JSON.stringify` on
 *   string leaves only (well-formed and deterministic since ES2019).
 * - Total: every exported function never throws. Hash helpers return a
 *   digest string even in impossible failure modes (see `hash.ts`).
 */

import type { EngineRange, RulePackageManifest } from './package-contracts';
import type {
	RuleDefinition,
	RuleHandlerReference,
	SelectorSet
} from './contracts';
import { sha256Hex } from './hash';

// ---------------------------------------------------------------------------
// Leaf serialization
// ---------------------------------------------------------------------------

/** Deterministic JSON string literal (JSON.stringify escapes well-formed). */
function serializeString(value: string): string {
	return JSON.stringify(value);
}

function serializeNumber(value: number): string {
	// Validated params numbers and priorities are finite integers; this
	// branch is only reached with values that already passed validation.
	return JSON.stringify(value);
}

function serializeStringList(values: readonly string[]): string {
	const parts: string[] = [];
	for (const value of values) parts.push(serializeString(value));
	return `[${parts.join(',')}]`;
}

// ---------------------------------------------------------------------------
// RuleDefinition
// ---------------------------------------------------------------------------

function serializeHandlerParams(
	params: Readonly<Record<string, string | number | boolean>>
): string {
	const keys = Object.keys(params).sort();
	const parts: string[] = [];
	for (const key of keys) {
		const value = params[key];
		let serialized: string;
		switch (typeof value) {
			case 'string':
				serialized = serializeString(value);
				break;
			case 'number':
				serialized = serializeNumber(value);
				break;
			case 'boolean':
				serialized = value ? 'true' : 'false';
				break;
			default:
				// Unreachable for validated values; keep total anyway.
				serialized = 'null';
				break;
		}
		parts.push(`${serializeString(key)}:${serialized}`);
	}
	return `{${parts.join(',')}}`;
}

function serializeHandler(handler: RuleHandlerReference): string {
	const parts: string[] = [serializeString(handler.id), serializeString(handler.version)];
	if (handler.params !== undefined) {
		parts.push(serializeHandlerParams(handler.params));
	}
	return `{"id":${parts[0] ?? 'null'},"version":${parts[1] ?? 'null'}${
		handler.params !== undefined ? `,"params":${parts[2] ?? '{}'}` : ''
	}}`;
}

function serializeSelectorSet(selectors: SelectorSet): string {
	const parts: string[] = [];
	if (selectors.content !== undefined) {
		parts.push(`"content":${serializeStringList(selectors.content)}`);
	}
	if (selectors.removeExact !== undefined) {
		parts.push(`"removeExact":${serializeStringList(selectors.removeExact)}`);
	}
	if (selectors.removePartial !== undefined) {
		parts.push(`"removePartial":${serializeStringList(selectors.removePartial)}`);
	}
	return `{${parts.join(',')}}`;
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

/**
 * Canonical engine range: the comparators joined with single spaces,
 * exactly the validated `op + version` string form. Serializing as the
 * string (not the parsed object) keeps the canonical form re-parseable.
 */
function serializeEngineRange(engineRange: EngineRange): string {
	const parts: string[] = [];
	for (const comparator of engineRange.comparators) {
		parts.push(`${comparator.op}${comparator.version}`);
	}
	return serializeString(parts.join(' '));
}

/**
 * Serialize a validated {@link RuleDefinition} into its canonical form.
 * Total: never throws.
 */
export function serializeRuleDefinition(rule: RuleDefinition): string {
	try {
		return serializeRuleDefinitionUnchecked(rule);
	} catch {
		return '';
	}
}

function serializeRuleDefinitionUnchecked(rule: RuleDefinition): string {
	const matchParts: string[] = [];
	if (rule.match.url !== undefined) {
		const urlParts: string[] = [];
		if (rule.match.url.hostnames !== undefined) {
			urlParts.push(`"hostnames":${serializeStringList(rule.match.url.hostnames)}`);
		}
		if (rule.match.url.pathPrefixes !== undefined) {
			urlParts.push(
				`"pathPrefixes":${serializeStringList(rule.match.url.pathPrefixes)}`
			);
		}
		matchParts.push(`"url":{${urlParts.join(',')}}`);
	}
	if (rule.match.dom !== undefined) {
		const domParts: string[] = [];
		if (rule.match.dom.requiredSelectors !== undefined) {
			domParts.push(
				`"requiredSelectors":${serializeStringList(rule.match.dom.requiredSelectors)}`
			);
		}
		if (rule.match.dom.forbiddenSelectors !== undefined) {
			domParts.push(
				`"forbiddenSelectors":${serializeStringList(rule.match.dom.forbiddenSelectors)}`
			);
		}
		matchParts.push(`"dom":{${domParts.join(',')}}`);
	}

	const parts: string[] = [
		`"id":${serializeString(rule.id)}`,
		`"match":{${matchParts.join(',')}}`
	];
	if (rule.selectors !== undefined) {
		parts.push(`"selectors":${serializeSelectorSet(rule.selectors)}`);
	}
	if (rule.handler !== undefined) {
		parts.push(`"handler":${serializeHandler(rule.handler)}`);
	}
	if (rule.priority !== undefined) {
		parts.push(`"priority":${serializeNumber(rule.priority)}`);
	}
	if (rule.excludes !== undefined) {
		parts.push(`"excludes":${serializeStringList(rule.excludes)}`);
	}
	return `{${parts.join(',')}}`;
}

/**
 * Serialize a validated {@link RulePackageManifest} into its canonical form.
 * Total: never throws.
 */
export function serializePackageManifest(manifest: RulePackageManifest): string {
	try {
		const parts: string[] = [
			`"id":${serializeString(manifest.id)}`,
			`"version":${serializeString(manifest.version)}`,
			`"engineRange":${serializeEngineRange(manifest.engineRange)}`,
			`"files":${serializeStringList(manifest.files)}`,
			`"hash":${serializeString(manifest.hash)}`
		];
		return `{${parts.join(',')}}`;
	} catch {
		return '';
	}
}

// ---------------------------------------------------------------------------
// Deterministic hash
// ---------------------------------------------------------------------------

/**
 * Deterministic content hash of a rule: SHA-256 over the canonical
 * serialization, as a `sha256-<64 lowercase hex>` integrity string.
 * Semantically equal rules (same canonical form) always hash identically.
 */
export function hashRuleDefinition(rule: RuleDefinition): string {
	return `sha256-${sha256Hex(serializeRuleDefinition(rule))}`;
}

/**
 * Deterministic content hash of a manifest: SHA-256 over the canonical
 * serialization (including the manifest's declared `hash` field), as a
 * `sha256-<64 lowercase hex>` integrity string.
 */
export function hashPackageManifest(manifest: RulePackageManifest): string {
	return `sha256-${sha256Hex(serializePackageManifest(manifest))}`;
}
