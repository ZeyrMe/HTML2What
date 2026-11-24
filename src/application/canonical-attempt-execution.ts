/**
 * RFC-6201 Story B: single-attempt canonical execution as an explicit
 * application helper.
 *
 * The orchestration body that historically lived inline in
 * `runAttemptCanonical` on the application session (everything after the
 * empty-document guard) moved here verbatim: merged attempt options, the
 * removal diagnostics sink, pre-context resolution, synchronous
 * source-extractor routing, live-source measurement cache preparation, the
 * per-attempt clone and pipeline-input assembly, the orchestrated five-stage
 * execution, and the canonical error recovery. The helper is a pure
 * restructuring — same order, same profile keys, same cache callbacks, same
 * extractor-stage merge semantics, same media bridge, same cover-image
 * commit timing, same error propagation — so behavior is unchanged.
 *
 * All session/DOM access flows through the injected
 * `CanonicalAttemptExecutionHost`; the helper imports no extraction session
 * class, stage-ports module, public facade, legacy response type, or legacy
 * adapter, and adds no public API.
 */

import { MetadataExtractor } from '../metadata';
import { ExtractionOptions, MetaTagItem } from '../types';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { ExtractionMetadataSnapshot } from './canonical-stage-metadata';
import {
	assembleCanonicalAttemptClone,
	assembleCanonicalAttemptInput
} from './canonical-attempt-assembly';
import { resolveCanonicalLiveMeasurements } from './canonical-live-measurements';
import { resolveCanonicalAttemptPrecontext } from './canonical-attempt-precontext';
import { recoverCanonicalAttemptError } from './canonical-error-recovery';
import { executeCanonicalStages } from './canonical-stage-execution';
import type { ExtractorStageMerge } from '../stages/canonical-extractor-merge';
import { type SourceExtractorOptions } from '../sources/execution';
import { extractSchemaOrgData } from '../stages/find/schema-org-data';
import { findSmallImages } from '../stages/filter/small-images';
import { decodeHTMLEntities } from '../utils/dom';
import { collectMetaTags } from './meta-tags';
import { createRemovalDiagnosticsSink } from '../diagnostics/removal-sink';
import { routeSyncSourceExtraction } from './sync-source-recovery';
import type { ProcessingContext } from '../core/input/create-context';
import {
	evaluateMobileStyles,
	type MobileStyleChange
} from '../core/input/prepare/mobile-styles';
import { removeImages } from '../core/input/prepare/remove-images';

/**
 * Minimal explicit host surface the attempt-execution helper may touch.
 * Implemented by the session owner; the helper performs no other session or
 * cache access. The schema.org cache accessors carry the extracted flag
 * semantics of the historical inline body (a cached miss-extraction flag is
 * distinct from a cached value).
 */
export interface CanonicalAttemptExecutionHost {
	/** The current engine-owned working document. */
	getWorkingDocument(): Document;
	/** The caller-owned, read-only source document (live measurements). */
	getSourceDocument(): Document;
	/** Processing context of the session. */
	getContext(): ProcessingContext;
	/** Session base options (defaults merged, before any attempt override). */
	getBaseOptions(): ExtractionOptions;
	/** Debug flag of the session. */
	isDebug(): boolean;
	/** Duration (ms) of the entry ownership clone timed in begin(). */
	getEntryCloneMs(): number;
	/** Explicit log port (delegates to the session `_log`). */
	log(...args: unknown[]): void;
	/** Session-cached schema.org data, if already extracted. */
	getCachedSchemaOrgData(): unknown;
	/** Persist the extracted schema.org data into the session cache. */
	cacheSchemaOrgData(data: unknown): void;
	/** Session-cached meta tags, if already collected. */
	getCachedMetaTags(): MetaTagItem[] | undefined;
	/** Persist the collected meta tags into the session cache. */
	cacheMetaTags(tags: MetaTagItem[]): void;
	/** Session-cached incumbent metadata, if already extracted. */
	getCachedMetadata(): ExtractionMetadataSnapshot | undefined;
	/** Persist the extracted incumbent metadata into the session cache. */
	cacheMetadata(metadata: ExtractionMetadataSnapshot): void;
	/** Session-cached mobile-style changes, if already measured. */
	getCachedMobileStyles(): MobileStyleChange[] | undefined;
	/** Persist the measured mobile-style changes into the session cache. */
	cacheMobileStyles(styles: MobileStyleChange[]): void;
	/** Session-cached small-image URL set, if already measured. */
	getCachedSmallImages(): Set<string> | undefined;
	/** Persist the measured small-image URL set into the session cache. */
	cacheSmallImages(images: Set<string>): void;
}

/**
 * Execute one canonical attempt body (post empty-document guard): merge the
 * attempt options, arm the removal diagnostics sink, resolve the attempt
 * pre-context (schema.org data, meta tags, metadata, removeImages), route the
 * synchronous source extractor, resolve the live-source measurements,
 * assemble the per-attempt clone and closed pipeline input, run the
 * orchestrated five-stage pipeline, and commit the cover-image upgrade
 * exactly once on the success path. Errors propagate into the canonical
 * error recovery with the same armed extractor-stage merge semantics as the
 * historical inline body.
 */
export function executeCanonicalAttempt(
	host: CanonicalAttemptExecutionHost,
	overrideOptions: Partial<ExtractionOptions>,
	startTime: number
): CanonicalStageExport {
	const profile: Record<string, number> = {};
	const doProfile = host.getBaseOptions().profile ?? false;
	const profileStep = <T>(name: string, fn: () => T): T => {
		if (!doProfile) return fn();
		const t = performance.now();
		const result = fn();
		profile[name] = Math.round(performance.now() - t);
		return result;
	};

	let options = {
		...host.getBaseOptions(),
		...overrideOptions
	};
	if (options.domRules?.contentSelector) {
		options = { ...options, contentSelector: options.domRules.contentSelector };
	}
	// RFC-2203 Story C: removal diagnostics are collected through an injected
	// sink instead of a shared debug array. Disabled (debug off) it is fully
	// inert; enabled it aggregates bounded, credential-free events and
	// projects them onto the canonical `CanonicalStageRemoval` snapshot at
	// export.
	const removalSink = createRemovalDiagnosticsSink(host.isDebug());

	// Extract schema.org data, cache meta tags/metadata across retries, and
	// honor the removeImages option — RFC-6201 Story B: this attempt
	// pre-context preparation moved into the pure application helper
	// (src/application/canonical-attempt-precontext.ts); same order, same
	// cache-hit semantics, extraction still runs on the caller-owned
	// working document through the host. The metadata URL binding uses the
	// merged attempt options, exactly like the historical inline body.
	const { schemaOrgData, metadata } = resolveCanonicalAttemptPrecontext({
		getCachedSchemaOrgData: () => host.getCachedSchemaOrgData(),
		cacheSchemaOrgData: (data) => host.cacheSchemaOrgData(data),
		extractSchemaOrgData: () =>
			extractSchemaOrgData({
				doc: host.getWorkingDocument(),
				decodeHtmlEntities: (text) =>
					decodeHTMLEntities(host.getWorkingDocument(), text),
				debug: host.isDebug()
			}),
		getCachedMetaTags: () => host.getCachedMetaTags(),
		cacheMetaTags: (tags) => host.cacheMetaTags(tags),
		collectMetaTags: () => collectMetaTags(host.getWorkingDocument()),
		getCachedMetadata: () => host.getCachedMetadata(),
		cacheMetadata: (extracted) => host.cacheMetadata(extracted),
		extractMetadata: (resolvedSchemaOrgData, pageMetaTags) =>
			MetadataExtractor.extract(
				host.getWorkingDocument(),
				resolvedSchemaOrgData,
				pageMetaTags,
				options.url
			),
		shouldRemoveImages: () => options.removeImages === true,
		removeImages: () => removeImages(host.getWorkingDocument())
	});

	// RFC-2201 Story C: extractor metadata for the selector/fallback stage
	// path. Set once the source adapter classifies an extractor's
	// output; merged into whatever this invocation returns (main result,
	// fallback body, or error result) exactly like the historical
	// recursive-call wrapper did.
	let extractorStage: ExtractorStageMerge | undefined;

	// RFC-4404 Story C: engine-internal media resource bridge. The recover
	// stage collects the recovered primary resources; the normalize-stage
	// dedup module folds them into the frozen RFC-3102 resource registry.
	// Migration-only wiring — not part of the public API.
	const mediaResourceBridge: {
		inputs: readonly import('../profile/resources').ResourceInput[];
	} = { inputs: [] };

	try {
		// RFC-6201 Story B: the synchronous source-extractor routing moved
		// into the pure application helper (src/application/sync-source-recovery.ts).
		// The host below is the minimal explicit surface: working document,
		// resolved/explicit URL, schema.org data, extractor options (from the
		// merged attempt options), incumbent metadata, debug flag, session
		// base options for the selector-stage rebuild, and the attempt start.
		const url = options.url || host.getWorkingDocument().URL;
		const routing = options.domRules !== undefined
			? { kind: 'none' as const }
			: routeSyncSourceExtraction({
			getWorkingDocument: () => host.getWorkingDocument(),
			getResolvedUrl: () => url,
			getExplicitUrl: () => host.getBaseOptions().url,
			getSchemaOrgData: () => schemaOrgData,
			getSourceExtractorOptions: (): SourceExtractorOptions => ({
				includeReplies: options.includeReplies as SourceExtractorOptions['includeReplies'],
				language: options.language,
				fetch: options.fetch
			}),
			getMetadata: () => metadata,
			isDebug: () => host.isDebug(),
			getBaseOptions: () => host.getBaseOptions(),
			getStartTime: () => startTime
		});
		if (routing.kind === 'selector-adapt-error') {
			// RFC-2201 Story C: the merge was armed before the original error
			// was rethrown; the helper returns both, and this owner still
			// performs the rethrow into the canonical error handling below
			// (same semantics — no pipeline run on this branch).
			extractorStage = routing.stage;
			throw routing.error;
		}
		if (routing.kind === 'html-output') {
			// The html stage keeps the direct source response path: the helper
			// built the canonical output over the same host inputs and this
			// invocation returns it directly — no pipeline, no recursive re-entry.
			return routing.output;
		}
		if (routing.kind === 'selector') {
			// RFC-2201 Story C: the extractor-owned selector enters the cleanup
			// pipeline with scoring and hidden-element removal disabled and all
			// retry overrides dropped (options rebuilt from the session base).
			// Selector hits and recoverable misses flow through the shared
			// pipeline below — the find stage resolves the selector and falls
			// back to automatic content location on a miss — and extractor
			// metadata merges into whatever this invocation returns.
			extractorStage = routing.stage;
			options = routing.options;
		}
		// Continue if there is no extractor...

		// Evaluate mobile styles on the live source document: the working
		// clone carries no CSSOM (styleSheets) of its own. Measure small images
		// on the live source document too: computed layout needs the source's
		// window, which clones do not carry (removal itself runs on the clone by
		// attribute match). Both are cached across retries — RFC-6201 Story B:
		// the cache preparation moved into the pure application helper
		// (src/application/canonical-live-measurements.ts); measurement still
		// runs on the caller-owned read-only source document via the host.
		const { mobileStyles, smallImages } = resolveCanonicalLiveMeasurements({
			getCachedMobileStyles: () => host.getCachedMobileStyles(),
			cacheMobileStyles: (styles) => host.cacheMobileStyles(styles),
			measureMobileStyles: () =>
				evaluateMobileStyles(host.getSourceDocument(), host.isDebug()),
			getCachedSmallImages: () => host.getCachedSmallImages(),
			cacheSmallImages: (images) => host.cacheSmallImages(images),
			measureSmallImages: () => findSmallImages(host.getSourceDocument(), host.isDebug())
		});

		// Clone document, apply the cached mobile styles, and assemble the
		// closed pipeline input: the pure application helper
		// (src/application/canonical-attempt-assembly.ts) performs the same
		// steps in the same order with the same profileStep keys — the
		// per-attempt clone folds the entry ownership clone timed in begin()
		// (RFC-2102 Story C) into `cloneDocument` so the profile reports the
		// total cloning cost. Shadow DOM flattening and streaming SSR
		// resolution already ran once on the working document at begin()
		// (prepareDocument); the per-attempt clone inherits those results, so
		// per-retry preparation is skipped to avoid repeating it on every
		// attempt.
		const clone = assembleCanonicalAttemptClone({
			getWorkingDocument: () => host.getWorkingDocument(),
			getEntryCloneMs: () => host.getEntryCloneMs(),
			getMobileStyles: () => mobileStyles,
			profileStep,
			getProfile: () => profile,
			isProfiling: () => doProfile
		});

		// RFC-2202 Story B / RFC-2401 Story B: from here on, the five extraction
		// steps (find/recover/filter/normalize/export) are
		// sequenced by the pure core orchestrator through the canonical stage
		// ports composed by the stage-execution helper. The adapters wrap each step exactly
		// as it ran inline — same order, same profileStep keys, same debug
		// removals, same fallback paths — so the public output is unchanged;
		// only the sequencing is owned by the core orchestrator.
		// RFC-6201 Story C: the stages consume a canonical, closed-set metadata
		// view; the internal metadata cache stays outside the canonical stage
		// contract. RFC-6201 Story B: that view, the cover-image upgrade bridge
		// and the historical in-place write-back (including across retries) are
		// assembled by the pure application helpers
		// (src/application/canonical-attempt-assembly.ts over
		// src/application/canonical-stage-metadata.ts) and committed explicitly
		// after the orchestrated attempt returns.
		//
		// RFC-6201 Story C: the tail wiring — one call into the unique five-stage
		// orchestrator over the stage ports, the one-shot cover-image commit, and
		// the payload projection — is owned by the pure application helper
		// (src/application/canonical-stage-execution.ts). Errors still propagate
		// to the canonical error recovery catch below.
		const attemptInput = assembleCanonicalAttemptInput(
			{
				profileStep,
				getProfile: () => profile,
				isProfiling: () => doProfile,
				getStartTime: () => startTime,
				// RFC-6201 Story C: explicit log port — same behavior as the
				// historical session `_log`, but the stage adapters no longer reach
				// into the host. Delegates to the single `_log` implementation.
				log: (...args: unknown[]) => host.log(...args),
				getMetadata: () => metadata,
				getSchemaOrgData: () => schemaOrgData
			},
			{
				clone,
				options,
				smallImages,
				removalSink,
				extractorStage,
				mediaResourceBridge
			}
		);
		// Structural stage-host view over the session host: same live getters
		// (debug/doc/sourceDoc/context/base options) the historical inline call
		// read off the session, without the helper importing the concrete class
		// or the stage-ports module.
		const stageHost = {
			get debug() {
				return host.isDebug();
			},
			get doc() {
				return host.getWorkingDocument();
			},
			get sourceDoc() {
				return host.getSourceDocument();
			},
			get context() {
				return host.getContext();
			},
			get options() {
				return host.getBaseOptions();
			}
		};
		return executeCanonicalStages(
			stageHost,
			attemptInput.input,
			attemptInput.commitCoverImageUpgrade
		);
	} catch (error) {
		// Never recover through an unfiltered document when host rules were requested.
		if (options.domRules !== undefined) throw error;
		// RFC-6201: the canonical error fallback moved into the pure
		// application helper (src/application/canonical-error-recovery.ts).
		// The host below is the minimal explicit surface: working document,
		// session base explicit URL, incumbent metadata, the armed extractor
		// stage merge (if any), and the attempt start timestamp.
		return recoverCanonicalAttemptError(
			{
				getWorkingDocument: () => host.getWorkingDocument(),
				getExplicitUrl: () => host.getBaseOptions().url,
				getMetadata: () => metadata,
				getExtractorStage: () => extractorStage,
				getStartTime: () => startTime
			},
			error
		);
	}
}
