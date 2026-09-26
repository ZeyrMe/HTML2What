/**
 * RFC-6201 Story B: synchronous source-extractor routing as an explicit
 * application helper.
 *
 * The routing branch historically lived inline at the top of the canonical
 * attempt body (`runAttemptCanonical` on the application session): build the source
 * extractor options, run the sync extractor, dispatch on the frozen
 * execution union (`none` / `stage`), and for the `stage` kind either return
 * the html-stage canonical output directly or arm the extractor stage merge
 * and rebuild the selector attempt options from the session base. The
 * selector-adapt-error arm-before-rethrow semantics are preserved as an
 * explicit routing branch: the helper returns the armed merge plus the
 * original error; the session owner rethrows it into its own canonical
 * error handling.
 *
 * All DOM/session access flows through the injected
 * `SyncSourceRecoveryHost`; the helper imports no extraction session,
 * orchestrator, legacy response type, or public facade, owns no five-stage
 * pipeline, and adds no public API.
 */

import type { ExtractionOptions } from '../types';
import type { CanonicalStageExport } from './contracts/canonical-extraction';
import type { ExtractorStageMerge } from '../stages/canonical-extractor-merge';
import { runSyncExtractor, type SourceExtractorOptions } from '../sources/execution';
import { buildCanonicalExtractorOutput } from '../stages/canonical-extractor-output';
import { buildExtractorSelectorAttemptOptions } from './attempt-options';

/**
 * Minimal explicit host surface the routing helper may touch. Implemented
 * by the session owner; the helper performs no other DOM or session access.
 */
export interface SyncSourceRecoveryHost {
	/** The current engine-owned working document. */
	getWorkingDocument(): Document;
	/** Resolved URL handed to the runner (`options.url || document.URL`). */
	getResolvedUrl(): string;
	/** Explicit URL used for relative resolution in the output builder. */
	getExplicitUrl(): string | undefined;
	/** Cached schema.org data. */
	getSchemaOrgData(): unknown;
	/** Extractor options forwarded to the sync runner. */
	getSourceExtractorOptions(): SourceExtractorOptions;
	/** Cached incumbent metadata for the html-stage output builder. */
	getMetadata(): {
		title: string;
		description: string;
		author: string;
		published: string;
		site: string;
		language: string;
	};
	/** Debug flag for the output builder's sanitizer logging. */
	isDebug(): boolean;
	/**
	 * Session base options (defaults merged, before any attempt override) the
	 * selector-stage attempt options are rebuilt from — historical recursive
	 * call semantics: retry overrides are dropped.
	 */
	getBaseOptions(): ExtractionOptions;
	/** Attempt start timestamp (ms) used for the html output's parseMs. */
	getStartTime(): number;
}

/** Frozen routing decision for the sync source-extractor branch. */
export type SyncSourceRouting =
	/** No registered extractor applied; the caller continues with automatic
	 * content location through the five-stage pipeline. */
	| { readonly kind: 'none' }
	/** Html stage: the caller returns this canonical output directly. */
	| { readonly kind: 'html-output'; readonly output: CanonicalStageExport }
	/** Selector stage: arm the extractor metadata merge and run the pipeline
	 * with the rebuilt selector attempt options (overrides dropped). */
	| {
			readonly kind: 'selector';
			readonly stage: ExtractorStageMerge;
			readonly options: ExtractionOptions;
	  }
	/** Selector adaptation threw (e.g. invalid selector). The merge is armed
	 * exactly as before the historical rethrow; the caller must throw
	 * `error` into its own canonical error handling. */
	| {
			readonly kind: 'selector-adapt-error';
			readonly stage: ExtractorStageMerge;
			readonly error: unknown;
	  };

/**
 * Route one synchronous source-extractor execution.
 *
 * Semantics frozen from the inline canonical attempt branch:
 * - `runSyncExtractor` receives the working document, resolved URL,
 *   schema.org data, and extractor options verbatim;
 * - a `selector-adapt-error` arms the extractor stage merge
 *   (variables + extractorType) and returns the original error — the
 *   owner rethrows it so the canonical error export still merges the
 *   extractor metadata;
 * - the html stage builds and returns its canonical output directly;
 * - the selector stage arms the same merge and rebuilds the attempt
 *   options from the session base (extractor selector kept, scoring and
 *   hidden-element removal disabled);
 * - `none` continues automatic content location with no merge armed.
 */
/** Sync extractor runner: same signature as `runSyncExtractor`. */
export type SyncExtractorRunner = typeof runSyncExtractor;

export function routeSyncSourceExtraction(
	host: SyncSourceRecoveryHost,
	runner: SyncExtractorRunner = runSyncExtractor
): SyncSourceRouting {
	const doc = host.getWorkingDocument();
	const extractorRun = runner(
		doc,
		host.getResolvedUrl(),
		host.getSchemaOrgData(),
		host.getSourceExtractorOptions()
	);

	if (extractorRun.kind === 'selector-adapt-error') {
		return Object.freeze({
			kind: 'selector-adapt-error' as const,
			stage: {
				variables: extractorRun.variables,
				extractorType: extractorRun.extractorId
			},
			error: extractorRun.error
		});
	}

	if (extractorRun.kind === 'stage') {
		const stageInput = extractorRun.stage;
		if (stageInput.kind === 'html') {
			return Object.freeze({
				kind: 'html-output' as const,
				output: buildCanonicalExtractorOutput({
					doc,
					contentHtml: stageInput.contentHtml,
					variables: extractorRun.variables,
					extractorId: extractorRun.extractorId,
					metadata: host.getMetadata(),
					startTime: host.getStartTime(),
					effectiveUrl: host.getExplicitUrl(),
					debug: host.isDebug()
				})
			});
		}

		return Object.freeze({
			kind: 'selector' as const,
			stage: {
				variables: extractorRun.variables,
				extractorType: extractorRun.extractorId
			},
			options: buildExtractorSelectorAttemptOptions(
				host.getBaseOptions(),
				stageInput.contentSelector
			)
		});
	}

	return Object.freeze({ kind: 'none' as const });
}
