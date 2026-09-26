import type { RemovalSnapshotEntry } from '../../types';
import type { DiagnosticAggregate } from '../../diagnostics/aggregate';

/**
 * Canonical extraction result contract (RFC-6201 Story B).
 *
 * The DOM-free result shape handed across the application extraction
 * boundary (`extractCanonicalAsync`). It is the successor to
 * `DefuddleResponse` as the internal hand-off: downstream consumers
 * (the hard-fork `read`, later the five-stage orchestrator) consume this
 * shape and must never see the legacy response type.
 *
 * Boundaries:
 * - No import of `DefuddleResponse` or any type that depends on it; the
 *   legacy-to-canonical projection lives once, at the application boundary
 *   (`src/application/extract.ts`), and is the only place that touches the
 *   legacy shape. When the pipeline itself is replaced (later RFC-6201
 *   stories) the projection is removed and the pipeline produces this
 *   contract directly.
 * - Fail-closed union: `success` carries the content payload plus the
 *   canonical metadata; `failure` carries a code from the closed set
 *   below. Unknown codes are rejected by the runtime guard.
 * - Pure types, frozen constants and guards only; DOM-free; no host
 *   globals.
 */

// ---------------------------------------------------------------------------
// Failure vocabulary
// ---------------------------------------------------------------------------

/** Closed set of canonical extraction failure codes. */
export const CANONICAL_EXTRACTION_FAILURE_CODES = Object.freeze([
	'aborted',
	'invalid-result',
] as const);

export type CanonicalExtractionFailureCode =
	(typeof CANONICAL_EXTRACTION_FAILURE_CODES)[number];

/** Runtime guard for the closed failure-code set (fail-closed). */
export function isCanonicalExtractionFailureCode(
	value: unknown,
): value is CanonicalExtractionFailureCode {
	return (
		typeof value === 'string' &&
		(CANONICAL_EXTRACTION_FAILURE_CODES as readonly string[]).includes(value)
	);
}

// ---------------------------------------------------------------------------
// Result shape
// ---------------------------------------------------------------------------

/** Canonical metadata carried by the extraction result. */
export interface CanonicalExtractionMetadata {
	readonly title: string;
	readonly description: string;
	readonly author: string;
	readonly published: string;
	readonly site: string;
}

/** One projected pipeline diagnostic (already credential-free). */
export interface CanonicalExtractionDiagnostic {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}

/** Wall-clock timing of the extraction. */
export interface CanonicalExtractionTiming {
	/** Parse/extract wall time in milliseconds. */
	readonly parseMs: number;
}

/**
 * Structured observability retained for the legacy facade projection.
 * These fields describe one stage attempt; they are not a public response
 * shape and are intentionally grouped away from canonical content metadata.
 */
export interface CanonicalStageObservability {
	readonly wordCount: number;
	readonly parseMs: number;
	readonly contentSelector?: string;
	readonly removals?: readonly CanonicalStageRemoval[];
	readonly diagnostics?: readonly DiagnosticAggregate[];
	readonly profile?: Readonly<Record<string, number>>;
}

/**
 * Credential-free removal summary used by stage observability — the
 * canonical {@link RemovalSnapshotEntry} projected by the RFC-2203 sink.
 */
export type CanonicalStageRemoval = RemovalSnapshotEntry;

/**
 * Canonical value emitted by the five-stage export port.
 *
 * The stage boundary carries normalized content and canonical metadata only;
 * the legacy `DefuddleResponse` projection is confined to the application
 * transition boundary while legacy response assembly is removed.
 */
export interface CanonicalStageExport {
	readonly contentHtml: string;
	readonly metadata: CanonicalStageMetadata;
	readonly extractorType?: string;
	readonly variables?: Readonly<Record<string, string>>;
	readonly observability: CanonicalStageObservability;
}

/** Stage-only metadata needed to preserve extractor language overrides. */
export interface CanonicalStageMetadata extends CanonicalExtractionMetadata {
	readonly language?: string;
}

/** A successful canonical extraction. */
export interface CanonicalExtractionSuccess {
	readonly status: 'success';
	/** The extracted content as an HTML fragment. */
	readonly contentHtml: string;
	/** Canonical metadata; all five keys are always present. */
	readonly metadata: CanonicalExtractionMetadata;
	/** Which extractor produced the content, when known. */
	readonly extractorType?: string;
	/** Fetched async variables (e.g. transcripts), when present. */
	readonly variables?: Readonly<Record<string, string>>;
	/** Projected pipeline diagnostics, when diagnostics were requested. */
	readonly diagnostics?: readonly CanonicalExtractionDiagnostic[];
	/** Wall-clock timing, when measured. */
	readonly timing?: CanonicalExtractionTiming;
}

/** A failed canonical extraction; no content payload is produced. */
export interface CanonicalExtractionFailure {
	readonly status: 'failure';
	readonly code: CanonicalExtractionFailureCode;
	readonly message: string;
}

/** The canonical extraction result union returned by the boundary. */
export type CanonicalExtractionResult =
	| CanonicalExtractionSuccess
	| CanonicalExtractionFailure;

const CANONICAL_SUCCESS_FIELDS = new Set([
	'status',
	'contentHtml',
	'metadata',
	'extractorType',
	'variables',
	'diagnostics',
	'timing',
]);

const CANONICAL_FAILURE_FIELDS = new Set(['status', 'code', 'message']);

const CANONICAL_METADATA_FIELDS = new Set([
	'title',
	'description',
	'author',
	'published',
	'site',
]);

const CANONICAL_STAGE_FIELDS = new Set([
	'contentHtml',
	'metadata',
	'extractorType',
	'variables',
	'observability',
]);

const CANONICAL_STAGE_METADATA_FIELDS = new Set([
	...CANONICAL_METADATA_FIELDS,
	'language',
]);

// ---------------------------------------------------------------------------
// Runtime guard
// ---------------------------------------------------------------------------

/**
 * Narrow runtime guard for the canonical result shape (fail-closed: unknown
 * statuses, unknown failure codes, missing content or metadata are rejected).
 */
export function isCanonicalExtractionResult(
	value: unknown,
): value is CanonicalExtractionResult {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as { status?: unknown; [key: string]: unknown };
	if (candidate.status === 'failure') {
		if (Object.keys(candidate).some((key) => !CANONICAL_FAILURE_FIELDS.has(key))) {
			return false;
		}
		return (
			isCanonicalExtractionFailureCode(candidate.code) &&
			typeof candidate.message === 'string'
		);
	}
	if (candidate.status !== 'success') return false;
	if (Object.keys(candidate).some((key) => !CANONICAL_SUCCESS_FIELDS.has(key))) {
		return false;
	}
	if (typeof candidate.contentHtml !== 'string') return false;
	const metadata = candidate.metadata as Record<string, unknown> | undefined;
	if (typeof metadata !== 'object' || metadata === null) return false;
	if (Object.keys(metadata).some((key) => !CANONICAL_METADATA_FIELDS.has(key))) {
		return false;
	}
	for (const key of ['title', 'description', 'author', 'published', 'site']) {
		if (typeof metadata[key] !== 'string') return false;
	}
	return true;
}

/** Runtime guard for the canonical five-stage export payload. */
export function isCanonicalStageExport(value: unknown): value is CanonicalStageExport {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const candidate = value as Record<string, unknown>;
	if (Object.keys(candidate).some((key) => !CANONICAL_STAGE_FIELDS.has(key))) return false;
	if (typeof candidate.contentHtml !== 'string') return false;
	const metadata = candidate.metadata;
	if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return false;
	if (Object.keys(metadata).some((key) => !CANONICAL_STAGE_METADATA_FIELDS.has(key))) return false;
	if (!isCanonicalExtractionResult({
		status: 'success',
		contentHtml: candidate.contentHtml,
		metadata: {
			title: (metadata as Record<string, unknown>).title,
			description: (metadata as Record<string, unknown>).description,
			author: (metadata as Record<string, unknown>).author,
			published: (metadata as Record<string, unknown>).published,
			site: (metadata as Record<string, unknown>).site,
		},
	})) return false;
	if ((metadata as Record<string, unknown>).language !== undefined && typeof (metadata as Record<string, unknown>).language !== 'string') return false;
	const observability = candidate.observability;
	if (typeof observability !== 'object' || observability === null || Array.isArray(observability)) return false;
	const observation = observability as Record<string, unknown>;
	if (typeof observation.wordCount !== 'number' || !Number.isFinite(observation.wordCount)) return false;
	if (typeof observation.parseMs !== 'number' || !Number.isFinite(observation.parseMs)) return false;
	if (Object.keys(observation).some((key) => !new Set([
		'wordCount', 'parseMs', 'contentSelector', 'removals', 'diagnostics', 'profile',
	]).has(key))) return false;
	if (observation.contentSelector !== undefined && typeof observation.contentSelector !== 'string') return false;
	if (observation.removals !== undefined && (!Array.isArray(observation.removals) || observation.removals.some((removal) => {
		if (typeof removal !== 'object' || removal === null || Array.isArray(removal)) return true;
		const candidate = removal as Record<string, unknown>;
		if (Object.keys(candidate).some((key) => !new Set(['step', 'selector', 'reason', 'text', 'path']).has(key))) return true;
		return typeof candidate.step !== 'string' || typeof candidate.text !== 'string' || typeof candidate.path !== 'string'
			|| (candidate.selector !== undefined && typeof candidate.selector !== 'string')
			|| (candidate.reason !== undefined && typeof candidate.reason !== 'string');
	}))) return false;
	if (observation.diagnostics !== undefined && !Array.isArray(observation.diagnostics)) return false;
	if (observation.profile !== undefined && (typeof observation.profile !== 'object' || observation.profile === null || Array.isArray(observation.profile)
		|| Object.values(observation.profile as Record<string, unknown>).some((duration) => typeof duration !== 'number' || !Number.isFinite(duration)))) return false;
	if (candidate.extractorType !== undefined && typeof candidate.extractorType !== 'string') return false;
	if (candidate.variables !== undefined && (typeof candidate.variables !== 'object' || candidate.variables === null || Array.isArray(candidate.variables)
		|| Object.values(candidate.variables as Record<string, unknown>).some((variable) => typeof variable !== 'string'))) return false;
	return true;
}
