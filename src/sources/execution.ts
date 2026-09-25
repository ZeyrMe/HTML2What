/**
 * RFC-6201 — source-owned extractor execution contract.
 *
 * This module owns the entire source-execution surface between the
 * application core and the site-extractor world:
 *
 * - registry lookups (`findExtractor` / `findAsyncExtractor` /
 *   `findPreferredAsyncExtractor`), forwarded through the source-owned
 *   registry provider (`./extractor-registry-provider`), which exclusively
 *   holds the dependency on the concrete registry module;
 * - the stable extractor id derivation (`getExtractorId`:
 *   `constructor.name` minus the `Extractor` suffix, lowercased);
 * - frozen execution unions (`ExtractorSyncRun`, `AsyncExtractorExecution`)
 *   produced by the sync/async execution runners (`runSyncExtractor`,
 *   `runAsyncExtractor`, `runPreferredAsyncExtractor`), which fold
 *   locate + probe + extract (+ stage classification for the sync run)
 *   into one call returning a frozen, discriminated execution;
 * - the pure stage classification lives in `./extractor-stage`
 *   (`adaptExtractorSource`), invoked by the sync runner only.
 *
 * The core must not import the concrete registry or any concrete extractor
 * module directly; it consumes only the structural contracts from
 * `./contracts` and the frozen executions declared here.
 *
 * Module constraints:
 * - No DOM implementation imports and no host globals; the `Document`
 *   parameter is the standard structural interface, the same port the
 *   registry already consumes.
 * - No `any`, no type-escape casts: every concrete extractor is
 *   structurally assignable to `ExtractorHandle` at the return sites, so
 *   the narrowing is total and checked by the compiler.
 * - Zero behavior change: the lookups are thin forwarders, and the runners
 *   preserve the historical sequence (lookup → probe → extract → stage
 *   classification, with the same arm-before-adapt throw semantics).
 */

import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorVariables
} from './contracts';
import { sourceExtractorRegistryProvider } from './extractor-registry-provider';
import { adaptExtractorSource } from './extractor-stage';
import type { ExtractorStageInput } from './extractor-stage';

export type { SourceExtractorOptions } from './contracts';

/** Frozen content-source classification from the source stage module. */
export type { ExtractorStageInput };

// ---------------------------------------------------------------------------
// Stable handle
// ---------------------------------------------------------------------------

/**
 * Structural view of a located extractor instance, re-exported from the
 * source-owned contract module. The core may only rely on the closed member
 * set of `SourceExtractor`; anything richer stays inside the extractor
 * runtime.
 */
export type { SourceExtractor };
export type ExtractorHandle = SourceExtractor;

/**
 * Derive the stable extractor id from the instance's class name, mirroring
 * the historical inline `constructor.name.replace('Extractor',
 * '').toLowerCase()` the core used before this module existed.
 */
export function getExtractorId(extractor: ExtractorHandle): string {
	return extractor.constructor.name.replace('Extractor', '').toLowerCase();
}

// ---------------------------------------------------------------------------
// Registry lookups (thin forwarders)
// ---------------------------------------------------------------------------

/**
 * An extractor lookup: given the working document, the effective URL,
 * optional schema.org data, and extractor options, locate a matching
 * extractor instance behind the stable handle. Returns `null` when no
 * registered extractor applies (the registry's own contract, including its
 * internal error logging).
 */
export type ExtractorFinder = (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
) => ExtractorHandle | null;

/**
 * An extractor execution runner: the lookup plus the extraction
 * (sync or async), folded into one call that returns a frozen execution
 * (or `null` when no registered extractor applies). Runner arguments are
 * forwarded to the underlying registry lookup verbatim.
 */
export type ExtractorRunner = (
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
) => Promise<AsyncExtractorExecution | null>;

/**
 * Frozen async execution of an extractor.
 *
 * Carries exactly what the engine core needs beyond the lookup: the stable
 * extractor id, the content HTML string, and the raw variables map. All
 * fields are readonly and the object is deep-frozen (variables included),
 * so downstream code cannot mutate the execution in flight. `null` (not a
 * union member) means no registered extractor applied, mirroring the
 * historical `finder(...)` null contract.
 */
export interface AsyncExtractorExecution {
	readonly extractorId: string;
	readonly contentHtml: string;
	readonly variables: SourceExtractorVariables | undefined;
}

/**
 * Sync registry lookup: first registered extractor whose `canExtract()`
 * passes. Arguments are forwarded to the registry verbatim.
 */
export function findExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): ExtractorHandle | null {
	const found = sourceExtractorRegistryProvider.findExtractor(document, url, schemaOrgData, options);
	return found;
}

/**
 * Async registry lookup: first registered extractor whose
 * `canExtractAsync()` passes. Arguments are forwarded verbatim.
 */
export function findAsyncExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): ExtractorHandle | null {
	const found = sourceExtractorRegistryProvider.findAsyncExtractor(document, url, schemaOrgData, options);
	return found;
}

/**
 * Preferred-async registry lookup: first registered extractor whose
 * `canExtractAsync() && prefersAsync()` passes. Arguments are forwarded
 * verbatim.
 */
export function findPreferredAsyncExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): ExtractorHandle | null {
	const found = sourceExtractorRegistryProvider.findPreferredAsyncExtractor(document, url, schemaOrgData, options);
	return found;
}

// ---------------------------------------------------------------------------
// Execution runners (frozen results)
// ---------------------------------------------------------------------------

/**
 * Frozen synchronous execution of an extractor.
 *
 * Discriminated on `kind`:
 * - `'none'`: no registered extractor applied (lookup miss or the
 *   post-lookup `canExtract()` re-check failed). Nothing further
 *   happened; the core continues with automatic content location.
 * - `'stage'`: extraction ran and the `contentSelector`/`contentHtml`
 *   stage classification produced a stage input. The core dispatches on
 *   `stage.kind` only.
 * - `'selector-adapt-error'`: extraction ran with a `contentSelector` set,
 *   but adapting that selector against the document threw (e.g. a
 *   structurally invalid selector). The historical pipeline caught that
 *   failure *after* arming the extractor metadata merge, so the run carries
 *   the same `extractorId`/`variables` the arm needs plus the original
 *   error, which the core rethrows into its own error handling.
 *
 * All successful runs are frozen: the wrapper is `Object.freeze`d and the
 * stage input is already frozen by `adaptExtractorSource`.
 */
export type ExtractorSyncRun =
	| { readonly kind: 'none' }
	| {
			readonly kind: 'stage';
			readonly extractorId: string;
			readonly variables: SourceExtractorVariables | undefined;
			readonly stage: ExtractorStageInput;
	  }
	| {
			readonly kind: 'selector-adapt-error';
			readonly extractorId: string;
			readonly variables: SourceExtractorVariables | undefined;
			readonly error: unknown;
	  };

/**
 * Locate, probe (`canExtract`, re-checked exactly as the historical core
 * did), extract, and adapt a sync extractor in one call. Arguments are
 * forwarded to the registry verbatim.
 *
 * Throw semantics are preserved from the historical core sequence:
 * `extract()` exceptions propagate unhandled (the metadata merge was never
 * armed before extraction); only the selector adaptation's exception is
 * captured and reported as `'selector-adapt-error'` so the caller can arm
 * the merge and rethrow, matching the byte-compatible legacy behavior.
 */
export function runSyncExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): ExtractorSyncRun {
	const extractor = sourceExtractorRegistryProvider.findExtractor(document, url, schemaOrgData, options);
	if (!extractor || !extractor.canExtract()) {
		return Object.freeze({ kind: 'none' });
	}

	const result = extractor.extract();
	const extractorId = getExtractorId(extractor);
	const variables: SourceExtractorVariables | undefined =
		result.variables === undefined ? undefined : Object.freeze({ ...result.variables });

	let stage: ExtractorStageInput;
	try {
		stage = adaptExtractorSource(document, result);
	} catch (error) {
		return Object.freeze({ kind: 'selector-adapt-error', extractorId, variables, error });
	}

	return Object.freeze({ kind: 'stage', extractorId, variables, stage });
}

/** Run one async extractor through an injected lookup. */
async function runExtractorWith(
	finder: ExtractorFinder,
	document: Document,
	url: string,
	schemaOrgData: unknown,
	options: SourceExtractorOptions | undefined
): Promise<AsyncExtractorExecution | null> {
	const extractor = finder(document, url, schemaOrgData, options);
	if (!extractor) return null;

	const result = await extractor.extractAsync();
	const execution: AsyncExtractorExecution = Object.freeze({
		extractorId: getExtractorId(extractor),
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
export async function runAsyncExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): Promise<AsyncExtractorExecution | null> {
	return runExtractorWith(findAsyncExtractor, document, url, schemaOrgData, options);
}

/**
 * Preferred-async runner: locate the first extractor whose async path is
 * strictly preferred and run `extractAsync()`, returning a frozen execution
 * (or `null`). Arguments are forwarded to the lookup verbatim.
 */
export async function runPreferredAsyncExtractor(
	document: Document,
	url: string,
	schemaOrgData?: unknown,
	options?: SourceExtractorOptions
): Promise<AsyncExtractorExecution | null> {
	return runExtractorWith(findPreferredAsyncExtractor, document, url, schemaOrgData, options);
}
