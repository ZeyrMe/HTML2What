/**
 * RFC-6201 Story B: per-attempt clone and pipeline input assembly as an
 * explicit application helper.
 *
 * The assembly steps historically lived inline in the canonical attempt body
 * (`runAttemptCanonical` on the application session): the per-attempt working
 * clone (cloneNode + adjacent text-node merge + entry-clone profile folding +
 * mobile-style application) and the construction of the closed
 * `PipelineAttemptInput` record handed to the core orchestrator together with
 * its cover-image upgrade commit handle. The helper is a verbatim
 * restructuring of that assembly — same order, same profileStep keys, same
 * bridge semantics — so DOM behavior and timing are unchanged. No five-stage
 * logic moves here.
 *
 * All session/DOM access flows through the injected hosts; the helper
 * imports no extraction session, orchestrator, stage ports implementation,
 * legacy response type, or public facade, and adds no public API.
 */

import type { PipelineAttemptInput } from '../stages/canonical-input';
import type { ExtractorStageMerge } from '../stages/canonical-extractor-merge';
import type { RemovalDiagnosticsSink } from '../diagnostics/removal-sink';
import type { MobileStyleChange } from '../core/input/prepare/mobile-styles';
import { applyMobileStyles } from '../core/input/prepare/mobile-styles';
import type { ResourceInput } from '../profile/resources';
import { assembleCanonicalStageMetadata, type ExtractionMetadataSnapshot } from './canonical-stage-metadata';

/**
 * Minimal explicit host surface the clone helper may touch. Implemented by
 * the session owner; the helper performs no other DOM or session access.
 */
export interface CanonicalAttemptCloneHost {
	/** The current engine-owned working document (post-begin(), pre-clone). */
	getWorkingDocument(): Document;
	/** Duration (ms) of the entry ownership clone timed in begin(). */
	getEntryCloneMs(): number;
	/** Cached mobile-style changes measured on the live source document. */
	getMobileStyles(): MobileStyleChange[];
	/** Profiling wrapper recording per-step durations into the profile. */
	profileStep<T>(name: string, fn: () => T): T;
	/** Profile accumulator the entry-clone duration is folded into. */
	getProfile(): Record<string, number>;
	/** Whether profiling is enabled (`options.profile ?? false`). */
	isProfiling(): boolean;
}

/**
 * Build the per-attempt working clone: clone the working document, merge
 * adjacent text nodes some DOM implementations create when parsing HTML
 * entities (e.g. `&#39;`), fold the entry ownership clone duration into the
 * `cloneDocument` profile entry when profiling, and apply the cached mobile
 * styles to the clone. Same step order and profileStep keys as the
 * historical inline body.
 */
export function assembleCanonicalAttemptClone(host: CanonicalAttemptCloneHost): Document {
	const clone = host.profileStep('cloneDocument', (): Document => {
		const clonedDocument = host.getWorkingDocument().cloneNode(true) as Document;
		// Merge adjacent text nodes that some DOM implementations (e.g. linkedom)
		// create when parsing HTML entities like &#39;
		clonedDocument.body?.normalize();
		return clonedDocument;
	});
	if (host.isProfiling()) {
		const profile = host.getProfile();
		profile.cloneDocument = (profile.cloneDocument ?? 0) + host.getEntryCloneMs();
	}
	host.profileStep('applyMobileStyles', () => {
		applyMobileStyles(clone, host.getMobileStyles());
	});
	return clone;
}

/**
 * Minimal explicit host surface the input-assembly helper may touch.
 * Implemented by the session owner.
 */
export interface CanonicalAttemptInputHost {
	/** Profiling wrapper forwarded onto the attempt input. */
	profileStep<T>(name: string, fn: () => T): T;
	/** Profile accumulator forwarded onto the attempt input. */
	getProfile(): Record<string, number>;
	/** Whether profiling is enabled, forwarded onto the attempt input. */
	isProfiling(): boolean;
	/** Attempt start timestamp (`Date.now()`), forwarded for `parseTime`. */
	getStartTime(): number;
	/** Explicit log port the stage adapters call (RFC-6201 Story C). */
	log(...args: unknown[]): void;
	/** Cached incumbent metadata projected into the canonical stage view. */
	getMetadata(): ExtractionMetadataSnapshot;
	/** Cached schema.org data (extracted before scripts are stripped). */
	getSchemaOrgData(): unknown;
}

/** Attempt-scoped parts the input assembly forwards verbatim. */
export interface CanonicalAttemptInputParts {
	/** Per-attempt working clone from {@link assembleCanonicalAttemptClone}. */
	readonly clone: Document;
	/** Merged attempt options (defaults + caller options + overrides). */
	readonly options: PipelineAttemptInput['options'];
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
	/** Removal diagnostics sink shared by the removal steps. */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Extractor metadata merge armed on the selector/fallback path, if any. */
	readonly extractorStage: ExtractorStageMerge | undefined;
	/** Engine-internal media resources collected during recover. */
	readonly mediaResourceBridge: { inputs: readonly ResourceInput[] };
}

/** Result of assembling the pipeline attempt input for one canonical attempt. */
export interface CanonicalAttemptInputAssembly {
	/** Closed attempt input handed to the core orchestrator. */
	readonly input: PipelineAttemptInput;
	/**
	 * Historical in-place cover-image upgrade write-back. Must be invoked by
	 * the attempt owner after the orchestrated attempt returns (never on the
	 * error path), exactly where the historical code assigned it.
	 */
	commitCoverImageUpgrade(): void;
}

/**
 * Assemble the closed `PipelineAttemptInput` for one canonical attempt: the
 * canonical stage metadata view and the cover-image upgrade bridge come from
 * the pure stage-metadata helper; everything else is forwarded verbatim from
 * the host and parts. No compatibility aliases, no second input contract.
 */
export function assembleCanonicalAttemptInput(
	host: CanonicalAttemptInputHost,
	parts: CanonicalAttemptInputParts
): CanonicalAttemptInputAssembly {
	const stageMetadataAssembly = assembleCanonicalStageMetadata(host.getMetadata());
	const input: PipelineAttemptInput = {
		clone: parts.clone,
		options: parts.options,
		metadata: stageMetadataAssembly.stageMetadata,
		schemaOrgData: host.getSchemaOrgData(),
		smallImages: parts.smallImages,
		removalSink: parts.removalSink,
		profileStep: host.profileStep,
		profile: host.getProfile(),
		doProfile: host.isProfiling(),
		startTime: host.getStartTime(),
		coverImage: stageMetadataAssembly.coverImage,
		extractorStage: parts.extractorStage,
		mediaResourceBridge: parts.mediaResourceBridge,
		log: (...args: unknown[]) => host.log(...args)
	};
	return {
		input,
		commitCoverImageUpgrade: stageMetadataAssembly.commitCoverImageUpgrade
	};
}
