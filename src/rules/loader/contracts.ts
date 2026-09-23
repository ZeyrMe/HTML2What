/**
 * RFC-5303 Story C — external rule-package loader contracts.
 *
 * Pure data contracts for the fail-closed loader that turns external
 * (serialized or decoded) rule-package data into a runtime-ready rule index.
 * The loader itself lives in `load-rule-package.ts`.
 *
 * Module constraints:
 * - Pure and DOM-free; type/data imports only, no host globals, no `fetch`,
 *   no dynamic imports.
 * - All accepted results are deeply frozen plain data; errors are frozen and
 *   never echo unvalidated external values.
 */

import type { CompatibilityErrorCode } from '../../compatibility/gate';
import type { CompileError } from '../compiler/contracts';
import type {
	LinkError,
	LinkedCompileUnit,
} from '../compiler/linking-contracts';
import type { UrlIndexError } from '../runtime/contracts';
import type { UrlRuleIndex } from '../runtime/contracts';

/** Why a load request was rejected (fail-closed, stable closed set). */
export type RulePackageLoadReason =
	/** The loader input itself is not a `{ rulePackage, registryManifest }` object. */
	| 'loader-input-invalid'
	/** The rule package was a string that is not valid JSON. */
	| 'package-json-invalid'
	/** The registry manifest was a string that is not valid JSON. */
	| 'registry-json-invalid'
	/** The rule package failed canonical compilation (malformed envelope/rules). */
	| 'compile-rejected'
	/** The compiled unit's ABI failed the compatibility gate. */
	| 'abi-mismatch'
	/** Linking against the registry manifest failed (unknown handler, params, selector, registry, dependency cycle). */
	| 'link-rejected'
	/** The URL candidate index could not be built from the compiled unit. */
	| 'index-rejected';

/** One frozen loader error. `cause` carries the internal structured error from the failing stage. */
export interface RulePackageLoadError {
	readonly reason: RulePackageLoadReason;
	/** Compatibility-gate error code; present only for `abi-mismatch`. */
	readonly code?: CompatibilityErrorCode;
	/** Field path or stage-local detail when known. */
	readonly field?: string;
	readonly cause?: CompileError | LinkError | UrlIndexError;
}

/**
 * Loader input: external rule-package data plus the published handler
 * registry manifest. `rulePackage` and `registryManifest` each accept a JSON
 * string (file contents) or an already-decoded object; the loader decodes
 * and re-validates both from `unknown`. The optional compatibility manifest
 * is injectable for hosts that pin one explicitly; production callers use
 * the current engine manifest.
 */
export interface RulePackageLoaderInput {
	readonly rulePackage: unknown;
	readonly registryManifest: unknown;
}

/** Runtime-ready load result: the linked unit and the URL candidate index. */
export interface LoadedRulePackage {
	/** Statically linked compile unit (selectors parsed, handlers resolved). */
	readonly linked: LinkedCompileUnit;
	/** URL-stage candidate index built from the same gate-checked compile unit. */
	readonly index: UrlRuleIndex;
}

/** Discriminated loader result; the loader never throws. */
export type LoadRulePackageResult =
	| { readonly ok: true; readonly value: LoadedRulePackage }
	| { readonly ok: false; readonly error: RulePackageLoadError };

/** Closed field set of the loader input envelope. */
export const RULE_PACKAGE_LOADER_INPUT_FIELDS: ReadonlySet<string> = new Set([
	'rulePackage',
	'registryManifest',
]);
