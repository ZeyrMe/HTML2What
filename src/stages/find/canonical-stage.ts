/**
 * RFC-6201 Store C — canonical find stage runner/host contract.
 *
 * Third narrow batch of the Store C wiring migration: the find stage is no
 * longer wired through the compat-style adapter factory (`createStagePorts`, module removed). This module owns the explicit canonical stage
 * contract for find: a narrow host view (debug flag plus the source
 * reference for the stage envelope), and the full port semantics — `run`
 * executes `locateMainContentElement` (contentSelector query, scored
 * fallback, `data-defuddle` expansion, schema.org text refinement) under the
 * `findMainContent` profile step and wraps it in the canonical
 * `LocatedContent` envelope, `skip` locates nothing (null root, zero
 * confidence, `find-skipped` evidence). The production path
 * (src/application/canonical-stage-execution.ts) calls this factory
 * directly; the bodies are the verbatim historical adapter wiring, so
 * behavior is unchanged.
 *
 * Module constraints:
 * - Depends only on the find-stage locate module and the pure core pipeline
 *   contracts. No dependency on `src/application/*`, the extraction session,
 *   any compat ports module, the pipeline adapter module, the pipeline runner,
 *   or any public facade.
 * - No host globals; documents, URLs, and the locate ports are injected.
 */

import type { LocatedContent, StageSourceReference } from '../../core/pipeline/contracts';
import { createLocatedContent } from '../../core/pipeline/contracts';
import { locateMainContentElement } from './locate-content';

/**
 * Content element located by find. `null` when nothing qualifies; the later
 * stages then pass through without touching the DOM and export emits the
 * sanitized-body fallback result. Structurally identical to the pipeline
 * adapter's `StageContentElement` but declared here so this module stays
 * independent of any compat ports module (deleted in the RFC-6201 Store C closing batch).
 */
export type FindStageContentElement = Element | null;

/** Canonical find stage host: the debug flag and the stage source reference. */
export interface CanonicalFindStageHost {
	/** Whether debug logging is enabled; feeds the scored locate fallback. */
	readonly debug: boolean;
	/** Source reference stamped onto every `LocatedContent` envelope. */
	readonly source: StageSourceReference;
}

/**
 * Structural view of the pipeline attempt input the find port consumes.
 * This is the stage-native view of the application attempt input, not an
 * alias of the application-layer attempt input: only the fields the locate
 * sequence actually reads (`clone`, `options.contentSelector`,
 * `schemaOrgData`, `profileStep`, `log`).
 */
export interface CanonicalFindStagePipelineInput {
	/** Per-attempt working clone the locate sequence queries. */
	readonly clone: Document;
	/** Merged attempt options; only `contentSelector` is consumed. */
	readonly options: { readonly contentSelector?: string };
	/** Cached schema.org data (extracted before scripts are stripped). */
	readonly schemaOrgData: unknown;
	/** Profiling wrapper recording the `findMainContent` duration. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Structured log sink for the locate sequence. */
	readonly log: (...args: unknown[]) => void;
}

/** The canonical find stage port: `run` executes, `skip` locates nothing. */
export interface CanonicalFindStage {
	run(pipeline: CanonicalFindStagePipelineInput): LocatedContent<FindStageContentElement>;
	skip(pipeline: CanonicalFindStagePipelineInput): LocatedContent<FindStageContentElement>;
}

/**
 * Build the canonical find stage port.
 *
 * Semantics frozen from the historical adapter:
 * - `run` executes the locate sequence owned by
 *   `src/stages/find/locate-content.ts` under the `findMainContent` profile
 *   step and emits the frozen `LocatedContent` envelope carrying the host
 *   source reference (confidence 1 with a located root, 0 without);
 * - `skip` locates nothing (null root, confidence 0, `find-skipped`
 *   evidence); export then emits the sanitized-body fallback result,
 *   matching the legacy no-main-content path.
 *
 * Locate errors propagate unchanged; no catching, retrying, or guessing a
 * fallback root (fail-closed).
 */
export function createCanonicalFindStage(
	host: CanonicalFindStageHost
): CanonicalFindStage {
	return {
		run: (pipeline) => {
			// Find main content. The locate sequence (contentSelector query,
			// scored fallback, data-defuddle expansion, schema.org text
			// refinement) is owned by the find-stage module
			// src/stages/find/locate-content.ts; this contract only wires the
			// canonical LocatedContent envelope.
			const mainContent = pipeline.profileStep('findMainContent', (): Element | null =>
				locateMainContentElement({
					clone: pipeline.clone,
					contentSelector: pipeline.options.contentSelector,
					schemaOrgData: pipeline.schemaOrgData,
					debug: host.debug,
					log: (...args) => pipeline.log(...args)
				})
			);

			return createLocatedContent(
				{
					root: mainContent,
					titleRoot: null,
					relatedRoots: [],
					confidence: mainContent ? 1 : 0,
					evidence: []
				},
				host.source
			);
		},
		// Skipping find locates nothing; export then emits the sanitized-body
		// fallback result, matching the legacy no-main-content path.
		skip: () =>
			createLocatedContent(
				{
					root: null,
					titleRoot: null,
					relatedRoots: [],
					confidence: 0,
					evidence: ['find-skipped']
				},
				host.source
			)
	};
}
