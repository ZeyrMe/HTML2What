/**
 * Canonical stage input metadata (RFC-6201 Story C).
 *
 * The closed-set, DOM-free metadata view consumed by the five canonical
 * stage modules (src/stages/{find,recover,filter,normalize,export}/canonical-stage.ts). It extends the canonical stage metadata contract
 * with the only additional field the stages touch — the cover/hero image URL
 * — and carries nothing else from the application-layer
 * `ExtractionMetadata` (domain, favicon, parseTime, wordCount, …). Application
 * metadata stays confined to the application runtime boundary
 * (src/application/runtime.ts + runtime-hosts.ts) and never reaches the
 * stage view.
 *
 * The cover image is threaded through a mutable holder owned by the attempt
 * input so the normalize stage can record a higher-resolution upgrade
 * without gaining write access to the application metadata object.
 */

import type { CanonicalStageMetadata } from '../application/contracts/canonical-extraction';
import type { RemovalDiagnosticsSink } from '../diagnostics/removal-sink';
import type { ProcessingContext } from '../core/input/create-context';

/**
 * Canonical metadata consumed by the five stage adapters. Closed set:
 * title, description, author, published, site, language (from the canonical
 * stage contract) plus image.
 */
export interface CanonicalStageInputMetadata extends CanonicalStageMetadata {
	/** Cover/hero image URL used by the cover-removal policy. */
	readonly image: string;
}

/**
 * Closed stage-only option view. The stage ports must not receive the full
 * public option bag; application code may still pass a wider object
 * structurally, but stage code can only consume these fields.
 */
export interface CanonicalStageOptions {
	readonly domRules?: import('../rules/contracts').ResolvedSiteRules;
	readonly url?: string;
	readonly contentSelector?: string;
	readonly removeExactSelectors?: boolean;
	readonly removePartialSelectors?: boolean;
	readonly removeHiddenElements?: boolean;
	readonly removeLowScoring?: boolean;
	readonly removeSmallImages?: boolean;
	readonly removeContentPatterns?: boolean;
	readonly profile?: boolean;

}

/** Mutable holder for the cover-image upgrade written by the normalize stage. */
export interface CoverImageUpgradeBridge {
	current: string;
}

/** Frozen closed field set of {@link CanonicalStageInputMetadata}. */
export const CANONICAL_STAGE_INPUT_METADATA_FIELDS: ReadonlySet<string> = new Set([
	'title',
	'description',
	'author',
	'published',
	'site',
	'language',
	'image',
]);

/**
 * Fail-closed runtime guard for the canonical stage input metadata: every
 * field must be present and a string, and no extra field is accepted.
 */
export function isCanonicalStageInputMetadata(
	value: unknown,
): value is CanonicalStageInputMetadata {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const candidate = value as Record<string, unknown>;
	if (Object.keys(candidate).some((key) => !CANONICAL_STAGE_INPUT_METADATA_FIELDS.has(key))) {
		return false;
	}
	for (const field of CANONICAL_STAGE_INPUT_METADATA_FIELDS) {
		if (typeof candidate[field] !== 'string') return false;
	}
	return true;
}

/**
 * Content element threaded through the five-step pipeline. `null` when find
 * locates no main content; the recover/filter/normalize ports then pass
 * through without mutating anything and export produces the sanitized-body
 * fallback result.
 */
export type StageContentElement = Element | null;

/**
 * Per-attempt pipeline input: a snapshot of everything the five extraction
 * steps need, captured once per invocation after the extractor routing has
 * settled. Accumulators (`removalSink`, `profile`) are the same objects the
 * stages write to, so timings and debug records keep their historical shape
 * (RFC-2203 Story C: removal records now arrive as deduplicated diagnostics
 * events and are projected onto the canonical `CanonicalStageRemoval`
 * snapshot at export); nothing here is replaced while the orchestrator runs.
 */
export interface PipelineAttemptInput {
	/** Per-attempt working clone; the removal steps mutate it. */
	readonly clone: Document;
	/** Merged options: defaults + caller options + retry/extractor overrides. */
	readonly options: CanonicalStageOptions;
	/** Canonical stage metadata view; DOM-free closed set (RFC-6201 Story C). */
	readonly metadata: CanonicalStageInputMetadata;
	/** Cached schema.org data (extracted before scripts are stripped). */
	readonly schemaOrgData: unknown;
	/** Small-image URL set measured on the live source document. */
	readonly smallImages: Set<string>;
	/** Removal diagnostics sink shared by the removal steps (RFC-2203 Story C). */
	readonly removalSink: RemovalDiagnosticsSink;
	/** Profiling wrapper recording per-step durations into `profile`. */
	readonly profileStep: <T>(name: string, fn: () => T) => T;
	/** Profile accumulator returned on the success path when profiling is on. */
	readonly profile: Record<string, number>;
	/** Whether profiling is enabled (`options.profile ?? false`). */
	readonly doProfile: boolean;
	/** Attempt start time, used for `parseTime`. */
	readonly startTime: number;
	/** Cover image URL holder; the normalize stage records upgrades here. */
	readonly coverImage: CoverImageUpgradeBridge;
	/** Extractor metadata merge armed on the selector/fallback path, if any. */
	readonly extractorStage: import('./canonical-extractor-merge').ExtractorStageMerge | undefined;
	/** Engine-internal media resources collected during recover. */
	readonly mediaResourceBridge: { inputs: readonly import('../profile/resources').ResourceInput[] };
	/** Explicit log port (RFC-6201 Story C stage host teardown). */
	readonly log: (...args: unknown[]) => void;
}

/**
 * Structural host view of the extraction runtime. The application attempt
 * host (src/application/runtime-hosts.ts,
 * `createAttemptExecutionHost`) implements this interface; the canonical
 * stage execution helper calls it exactly where the inline steps did.
 */
export interface StageHost {
	readonly debug: boolean;
	readonly doc: Document;
	readonly sourceDoc: Document;
	readonly context: ProcessingContext;
	readonly options: Pick<CanonicalStageOptions, 'url' | 'profile'>;
}
