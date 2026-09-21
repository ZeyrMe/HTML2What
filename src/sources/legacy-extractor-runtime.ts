/**
 * RFC-4406 Story C — legacy extractor runtime/registry adapter.
 *
 * This module is the single boundary through which the engine core
 * (`src/defuddle.ts`) reaches the legacy site-extractor runtime. It
 * centrally owns every dependency on the legacy extractor world:
 *
 * - `src/extractor-registry.ts` (and, transitively, the concrete extractors
 *   it registers), and
 * - `src/extractors/_base.ts` (the legacy `BaseExtractor` contract).
 *
 * The core must not import any of those modules directly; it consumes only
 * the stable structural contracts and lookup functions declared here.
 *
 * What this adapter provides:
 * - `findLegacyExtractor` / `findAsyncLegacyExtractor` /
 *   `findPreferredAsyncLegacyExtractor`: the registry's sync, async, and
 *   preferred-async lookups. Each forwards its runner arguments
 *   (`document`, `url`, `schemaOrgData`, `options`) to the registry verbatim
 *   and returns the located instance behind the stable
 *   `LegacyExtractorHandle` structural interface — the core never sees the
 *   `BaseExtractor` class.
 * - `legacyExtractorId`: the stable extractor id derivation the core used to
 *   inline (`constructor.name` minus the `Extractor` suffix, lowercased).
 * - `LegacyExtractorOptions` / `LegacyExtractorResult`: the legacy option and
 *   result shapes, re-exported as the stable contracts the core programs
 *   against instead of importing `src/extractors/_base` or
 *   `src/types/extractors` extractor plumbing.
 * - `adaptLegacyExtractorSource` (RFC-2201 Story C): the legacy
 *   `contentSelector`/`contentHtml` compatibility conversion. The conversion
 *   itself lives in `src/extractors/legacy-source-adapter.ts` and is
 *   re-exported here so the core's source-adapter boundary stays inside
 *   `src/sources` — the core performs no registry lookup and no direct
 *   `./extractors/*` import.
 * - `runSyncLegacyExtractor` / `runAsyncLegacyExtractor` /
 *   `runPreferredAsyncLegacyExtractor`: frozen execution runners. They fold
 *   locate + `canExtract`/probe + `extract`/`extractAsync` (and, for the
 *   sync run, the `contentSelector`/`contentHtml` stage adaptation) into a
 *   single call that returns a frozen, discriminated execution. The core
 *   dispatches on the discriminant only — it never invokes extractor
 *   methods or reads raw `contentSelector`/`contentHtml` fields itself.
 *
 * Module constraints:
 * - No DOM implementation imports and no host globals; the `Document`
 *   parameter is the standard structural interface, the same port the
 *   legacy registry already consumes.
 * - No `any`, no type-escape casts: `BaseExtractor` is structurally
 *   assignable to `LegacyExtractorHandle` at the return sites, so the
 *   narrowing is total and checked by the compiler.
 * - Zero behavior change: the lookups are thin forwarders, and the runners
 *   preserve the historical core sequence (lookup → probe → extract →
 *   stage adaptation, with the same arm-before-adapt throw semantics).
 *   The legacy registry, extractors, and the selector/HTML compatibility
 *   conversion are untouched and stay importable from their original paths
 *   (tests and the migration inventory still use them).
 */

import { ExtractorRegistry } from '../extractor-registry';
import type { BaseExtractor, ExtractorOptions } from '../extractors/_base';
import type { ExtractorResult, ExtractorVariables } from '../types/extractors';
import { adaptLegacyExtractorSource } from '../extractors/legacy-source-adapter';
import type { LegacyExtractorStageInput } from '../extractors/legacy-source-adapter';

// ---------------------------------------------------------------------------
// Stable legacy contracts (re-exported, never redefined)
// ---------------------------------------------------------------------------

/** Legacy runner options; the core programs against this, not `_base`. */
export type LegacyExtractorOptions = ExtractorOptions;

/** Legacy extractor result shape (content, contentHtml, selector, variables). */
export type LegacyExtractorResult = ExtractorResult;

/** Frozen content-source classification from the legacy source adapter. */
export type { LegacyExtractorStageInput };

/**
 * Legacy `contentSelector`/`contentHtml` compatibility conversion
 * (RFC-2201 Story C), re-exported at the source-adapter boundary.
 */
export { adaptLegacyExtractorSource };

// ---------------------------------------------------------------------------
// Stable handle
// ---------------------------------------------------------------------------

/**
 * Structural view of a located legacy extractor instance.
 *
 * `BaseExtractor` satisfies this interface (every member is part of the
 * legacy base contract; the `constructor` requirement is met by every class
 * instance), so registry results are assignable to this handle without any
 * cast. The core may only rely on these members; anything richer stays
 * inside the legacy runtime.
 */
export interface LegacyExtractorHandle {
	/** Synchronous extractability probe (registry sync lookup predicate). */
	canExtract(): boolean;
	/** Async extractability probe (registry async lookup predicate). */
	canExtractAsync(): boolean;
	/** Whether the async path is strictly preferred over sync. */
	prefersAsync(): boolean;
	/** Synchronous extraction. */
	extract(): LegacyExtractorResult;
	/** Async extraction; defaults to the sync path in the base contract. */
	extractAsync(): Promise<LegacyExtractorResult>;
	/** Class identity, exposed only as a name for the stable id derivation. */
	readonly constructor: { readonly name: string };
}

/**
 * Derive the stable extractor id from the instance's class name, mirroring
 * the historical inline `constructor.name.replace('Extractor',
 * '').toLowerCase()` the core used before this adapter existed.
 */
export function legacyExtractorId(extractor: LegacyExtractorHandle): string {
	return extractor.constructor.name.replace('Extractor', '').toLowerCase();
}

// ---------------------------------------------------------------------------
// Registry lookups (thin forwarders)
// ---------------------------------------------------------------------------

/**
 * A legacy extractor lookup: given the working document, the effective URL,
 * optional schema.org data, and legacy runner options, locate a matching
 * extractor instance behind the stable handle. Returns `null` when no
 * registered extractor applies (the registry's own historical contract,
 * including its internal error logging).
 */
export type LegacyExtractorFinder = (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
) => LegacyExtractorHandle | null;

/**
 * A legacy extractor execution runner: the lookup plus the extraction
 * (sync or async), folded into one call that returns a frozen execution
 * (or `null` when no registered extractor applies). Runner arguments are
 * forwarded to the underlying registry lookup verbatim.
 */
export type LegacyExtractorRunner = (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
) => Promise<LegacyAsyncExtractorExecution | null>;

/**
 * Frozen async execution of a legacy extractor.
 *
 * Carries exactly what the engine core needs beyond the lookup: the stable
 * extractor id, the content HTML string, and the raw variables map. All
 * fields are readonly and the object is deep-frozen (variables included),
 * so downstream code cannot mutate the execution in flight. `null` (not a
 * union member) means no registered extractor applied, mirroring the
 * historical `finder(...)` null contract.
 */
export interface LegacyAsyncExtractorExecution {
	readonly extractorId: string;
	readonly contentHtml: string;
	readonly variables: ExtractorVariables | undefined;
}

/**
 * Sync registry lookup: first registered extractor whose `canExtract()`
 * passes. Arguments are forwarded to the legacy registry verbatim.
 */
export function findLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): LegacyExtractorHandle | null {
	const found: BaseExtractor | null = ExtractorRegistry.findExtractor(document, url, schemaOrgData, options);
	return found;
}

/**
 * Async registry lookup: first registered extractor whose
 * `canExtractAsync()` passes. Arguments are forwarded verbatim.
 */
export function findAsyncLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): LegacyExtractorHandle | null {
	const found: BaseExtractor | null = ExtractorRegistry.findAsyncExtractor(document, url, schemaOrgData, options);
	return found;
}

/**
 * Preferred-async registry lookup: first registered extractor whose
 * `canExtractAsync() && prefersAsync()` passes. Arguments are forwarded
 * verbatim.
 */
export function findPreferredAsyncLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): LegacyExtractorHandle | null {
	const found: BaseExtractor | null = ExtractorRegistry.findPreferredAsyncExtractor(document, url, schemaOrgData, options);
	return found;
}

// ---------------------------------------------------------------------------
// Execution runners (frozen results)
// ---------------------------------------------------------------------------

/**
 * Frozen synchronous execution of a legacy extractor.
 *
 * Discriminated on `kind`:
 * - `'none'`: no registered extractor applied (lookup miss or the
 *   historical post-lookup `canExtract()` re-check failed). Nothing further
 *   happened; the core continues with automatic content location.
 * - `'stage'`: extraction ran and the legacy
 *   `contentSelector`/`contentHtml` compatibility conversion produced a
 *   stage input. The core dispatches on `stage.kind` only.
 * - `'selector-adapt-error'`: extraction ran with a `contentSelector` set,
 *   but adapting that selector against the document threw (e.g. a
 *   structurally invalid selector). The historical pipeline caught that
 *   failure *after* arming the extractor metadata merge, so the run carries
 *   the same `extractorId`/`variables` the arm needs plus the original
 *   error, which the core rethrows into its own error handling.
 *
 * All successful runs are frozen: the wrapper is `Object.freeze`d and the
 * stage input is already frozen by `adaptLegacyExtractorSource`.
 */
export type LegacyExtractorSyncRun =
	| { readonly kind: 'none' }
	| {
			readonly kind: 'stage';
			readonly extractorId: string;
			readonly variables: ExtractorVariables | undefined;
			readonly stage: LegacyExtractorStageInput;
	  }
	| {
			readonly kind: 'selector-adapt-error';
			readonly extractorId: string;
			readonly variables: ExtractorVariables | undefined;
			readonly error: unknown;
	  };

/**
 * Locate, probe (`canExtract`, re-checked exactly as the historical core
 * did), extract, and adapt a legacy sync extractor in one call.
 * Arguments are forwarded to the registry verbatim.
 *
 * Throw semantics are preserved from the historical core sequence:
 * `extract()` exceptions propagate unhandled (the metadata merge was never
 * armed before extraction); only the selector adaptation's exception is
 * captured and reported as `'selector-adapt-error'` so the caller can arm
 * the merge and rethrow, matching the byte-compatible legacy behavior.
 */
export function runSyncLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): LegacyExtractorSyncRun {
	const extractor = ExtractorRegistry.findExtractor(document, url, schemaOrgData, options);
	if (!extractor || !extractor.canExtract()) {
		return Object.freeze({ kind: 'none' });
	}

	const result = extractor.extract();
	const extractorId = legacyExtractorId(extractor);
	const variables: ExtractorVariables | undefined =
		result.variables === undefined ? undefined : Object.freeze({ ...result.variables });

	let stage: LegacyExtractorStageInput;
	try {
		stage = adaptLegacyExtractorSource(document, result);
	} catch (error) {
		return Object.freeze({ kind: 'selector-adapt-error', extractorId, variables, error });
	}

	return Object.freeze({ kind: 'stage', extractorId, variables, stage });
}

/** Run one legacy async extractor through an injected lookup. */
async function runLegacyExtractorWith(
	finder: LegacyExtractorFinder,
	document: Document,
	url: string,
	schemaOrgData: unknown,
	options: LegacyExtractorOptions | undefined
): Promise<LegacyAsyncExtractorExecution | null> {
	const extractor = finder(document, url, schemaOrgData, options);
	if (!extractor) return null;

	const result = await extractor.extractAsync();
	const execution: LegacyAsyncExtractorExecution = Object.freeze({
		extractorId: legacyExtractorId(extractor),
		contentHtml: result.contentHtml,
		variables: result.variables === undefined ? undefined : Object.freeze({ ...result.variables })
	});
	return execution;
}

/**
 * Async runner: locate the first async-capable extractor and run
 * `extractAsync()`, returning a frozen execution (or `null`). Arguments are
 * forwarded to the lookup verbatim.
 */
export async function runAsyncLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): Promise<LegacyAsyncExtractorExecution | null> {
	return runLegacyExtractorWith(findAsyncLegacyExtractor, document, url, schemaOrgData, options);
}

/**
 * Preferred-async runner: locate the first extractor whose async path is
 * strictly preferred and run `extractAsync()`, returning a frozen execution
 * (or `null`). Arguments are forwarded to the lookup verbatim.
 */
export async function runPreferredAsyncLegacyExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: LegacyExtractorOptions
): Promise<LegacyAsyncExtractorExecution | null> {
	return runLegacyExtractorWith(findPreferredAsyncLegacyExtractor, document, url, schemaOrgData, options);
}
