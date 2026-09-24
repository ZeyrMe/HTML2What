/**
 * Canonical stage input metadata (RFC-6201 Story C).
 *
 * The closed-set, DOM-free metadata view consumed by the five stage adapters
 * in src/stages/ports.ts. It extends the canonical stage metadata contract
 * with the only additional field the stages touch — the cover/hero image URL
 * — and deliberately carries nothing else from the legacy
 * `DefuddleMetadata` (domain, favicon, parseTime, wordCount, …). Legacy
 * metadata stays confined to the old projection/facade boundary
 * (src/application/extraction-session.ts) rather than a legacy response.
 *
 * The cover image is threaded through a mutable holder owned by the attempt
 * input so the normalize stage can record a higher-resolution upgrade
 * without gaining write access to the legacy metadata object.
 */

import type { CanonicalStageMetadata } from '../application/contracts/canonical-extraction';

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
 * Closed stage-only option view. The five ports must not receive the full
 * public/legacy option bag; application code may still pass a wider object
 * structurally, but stage code can only consume these fields.
 */
export interface CanonicalStageOptions {
	readonly url?: string;
	readonly contentSelector?: string;
	readonly removeExactSelectors?: boolean;
	readonly removePartialSelectors?: boolean;
	readonly removeHiddenElements?: boolean;
	readonly removeLowScoring?: boolean;
	readonly removeSmallImages?: boolean;
	readonly removeContentPatterns?: boolean;
	readonly standardize?: boolean;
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
