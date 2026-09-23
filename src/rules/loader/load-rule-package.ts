/**
 * RFC-5303 Story C — external rule-package loader.
 *
 * The single production boundary that turns external rule-package data into
 * a runtime-ready rule index. The loader accepts a serialized (JSON string)
 * or decoded rule-package envelope plus the published handler registry
 * manifest, and composes the existing fail-closed stages in fixed order:
 *
 * 1. decode both inputs (hostile input, malformed JSON → frozen error);
 * 2. `compileRulePackage()` — canonical, sorted, hashed compile unit
 *    (unknown fields, non-data values, malformed rules/manifests are
 *    rejected as frozen error data);
 * 3. the RFC-5303 compatibility gate (`checkCompatibility`) on the compiled
 *    unit's ABI triple — any handler/compiler/engine ABI mismatch is
 *    rejected with the gate's stable error code *before* linking;
 * 4. `linkRulePackage()` — selector parsing + static handler resolution
 *    (unknown handlers, incompatible versions, bad params, invalid
 *    selectors, registry dependency cycles all fail closed);
 * 5. `buildUrlRuleIndexFromUnit()` — the URL candidate index over the same
 *    gate-checked compile unit.
 *
 * The gate runs on the compiled unit's ABI triple because that is the
 * contract `checkRulePackageCompatibility` checks; a source envelope
 * (`{ manifest, rules }`) carries no ABI fields of its own — the compiler
 * stamps them. Compilation itself never executes, fetches, or imports rule
 * data, so nothing unverified can leak: only the linked unit and the index
 * built from gate-checked data are returned.
 *
 * Module constraints:
 * - Pure and DOM-free; imports only the pure rules schema/compiler/runtime
 *   modules and the compatibility gate. No network, no dynamic imports, no
 *   host globals, no handler instantiation, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: never throws; every result is frozen plain data.
 */

import {
	checkCompatibility,
	type CompatibilityErrorCode,
} from '../../compatibility/gate';
import {
	CURRENT_COMPATIBILITY_MANIFEST,
	type CompatibilityManifest,
} from '../../compatibility/manifest';
import { compileRulePackage } from '../compiler/compile';
import type { CompileError } from '../compiler/contracts';
import { linkRulePackage } from '../compiler/link';
import type { LinkError } from '../compiler/linking-contracts';
import { buildUrlRuleIndexFromUnit } from '../runtime/url-index';
import type { UrlIndexError } from '../runtime/contracts';
import {
	RULE_PACKAGE_LOADER_INPUT_FIELDS,
} from './contracts';
import type {
	LoadRulePackageResult,
	RulePackageLoadError,
	RulePackageLoadReason,
	RulePackageLoaderInput,
} from './contracts';

// ---------------------------------------------------------------------------
// Error helper
// ---------------------------------------------------------------------------

function loadFail(
	reason: RulePackageLoadReason,
	extra?: {
		code?: CompatibilityErrorCode;
		field?: string;
		cause?: CompileError | LinkError | UrlIndexError;
	},
): { ok: false; error: RulePackageLoadError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(extra !== undefined && extra.code !== undefined ? { code: extra.code } : {}),
			...(extra !== undefined && extra.field !== undefined ? { field: extra.field } : {}),
			...(extra !== undefined && extra.cause !== undefined ? { cause: extra.cause } : {}),
		}),
	};
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/**
 * Decode one loader input: a JSON string is parsed (strict JSON only); any
 * other value passes through structurally for the downstream validators.
 */
function decodeJson(
	value: unknown,
	jsonReason: RulePackageLoadReason,
): { ok: true; value: unknown } | { ok: false; error: RulePackageLoadError } {
	if (typeof value !== 'string') return { ok: true, value };
	try {
		return { ok: true, value: JSON.parse(value) as unknown };
	} catch {
		return { ok: false, error: loadFail(jsonReason).error };
	}
}

// ---------------------------------------------------------------------------
// Public loader API
// ---------------------------------------------------------------------------

/**
 * Load an external rule package for the engine runtime.
 *
 * `input.rulePackage` is the package envelope `{ manifest, rules }` as a
 * JSON string (file contents) or decoded object; `input.registryManifest`
 * is the published handler registry manifest in the same forms. Malformed
 * packages, hostile input, ABI mismatches, unknown handlers, invalid
 * selectors and registry dependency cycles all fail closed with a frozen
 * error; nothing is executed, fetched, or imported while loading. Never
 * throws.
 */
export function loadRulePackage(
	input: unknown,
	compatibilityManifest: CompatibilityManifest = CURRENT_COMPATIBILITY_MANIFEST,
): LoadRulePackageResult {
	try {
		return loadRulePackageUnchecked(input, compatibilityManifest);
	} catch {
		// Unreachable for data inputs (all stages are total); the loader
		// boundary stays fail-closed instead of leaking exceptions.
		return loadFail('loader-input-invalid');
	}
}

function loadRulePackageUnchecked(
	input: unknown,
	compatibilityManifest: CompatibilityManifest,
): LoadRulePackageResult {
	// Loader input envelope: closed field set, hostile input rejected here.
	const record = asRecord(input);
	if (record === undefined) {
		return loadFail('loader-input-invalid');
	}
	for (const key of Object.keys(record)) {
		if (!RULE_PACKAGE_LOADER_INPUT_FIELDS.has(key)) {
			return loadFail('loader-input-invalid', { field: key });
		}
	}
	const rawPackage: unknown = record['rulePackage'];
	const rawRegistry: unknown = record['registryManifest'];
	if (rawPackage === undefined || rawRegistry === undefined) {
		return loadFail('loader-input-invalid');
	}

	// Stage 1 — decode both inputs from unknown (malformed JSON fails closed).
	const decodedPackage = decodeJson(rawPackage, 'package-json-invalid');
	if (!decodedPackage.ok) return decodedPackage;
	const decodedRegistry = decodeJson(rawRegistry, 'registry-json-invalid');
	if (!decodedRegistry.ok) return decodedRegistry;

	// Stage 2 — canonical compilation (re-validates everything from unknown).
	const unitResult = compileRulePackage(decodedPackage.value);
	if (!unitResult.ok) {
		return loadFail('compile-rejected', { cause: unitResult.error });
	}
	const unit = unitResult.value;

	// Stage 3 — compatibility gate on the compiled ABI triple, before any
	// linking or indexing can accept the unit.
	const gate = checkCompatibility(
		{
		kind: 'rule-package',
		value: {
				// Handler implementations are supplied by this engine's published
				// registry, so compare their ABI against the requested target manifest
				// instead of echoing the target value into the gate.
				handlerAbi: CURRENT_COMPATIBILITY_MANIFEST.handlerAbi,
				ruleCompilerAbi: unit.compilerAbi,
				ruleEngineAbi: unit.engineAbi,
			},
		},
		compatibilityManifest,
	);
	if (gate.status !== 'compatible') {
		return loadFail('abi-mismatch', { code: gate.error.code });
	}

	// Stage 4 — static linking against the published registry manifest.
	const linkResult = linkRulePackage(
		decodedPackage.value,
		decodedRegistry.value,
		compatibilityManifest,
	);
	if (!linkResult.ok) {
		return loadFail('link-rejected', { cause: linkResult.error });
	}

	// Stage 5 — URL candidate index over the same gate-checked unit.
	const indexResult = buildUrlRuleIndexFromUnit(unit, compatibilityManifest);
	if (!indexResult.ok) {
		return loadFail('index-rejected', { cause: indexResult.error });
	}

	return Object.freeze({
		ok: true,
		value: Object.freeze({
			linked: linkResult.value,
			index: indexResult.value,
		}),
	});
}
