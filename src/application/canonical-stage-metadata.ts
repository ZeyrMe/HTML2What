/**
 * Canonical stage metadata assembly for one extraction attempt
 * (RFC-6201 Story B: 运行时 shell 内部拆解；该 shell 已由 RFC-7201 Story C 删除).
 *
 * Internal application helper — not part of the public package exports.
 * It owns exactly what used to be assembled inline inside the historical
 * `runAttemptCanonical()` attempt body:
 *
 * - the closed seven-field `CanonicalStageInputMetadata` projection of the
 *   session's metadata snapshot (a value snapshot taken at assembly time;
 *   the stage view never reflects later mutations of the snapshot);
 * - the `CoverImageUpgradeBridge` holder seeded from the snapshot's image so
 *   the normalize stage can record a higher-resolution upgrade without write
 *   access to the snapshot;
 * - the historical in-place write-back of the upgraded cover image onto the
 *   session's cached metadata (including across retries), performed only
 *   when the owner explicitly commits after the orchestrated attempt.
 *
 * No retry/fallback decision and no DOM access live here. Behavior is
 * byte-for-byte the historical inline assembly (same fields, same seeding,
 * same write-back timing).
 */

import type {
	CanonicalStageInputMetadata,
	CoverImageUpgradeBridge,
} from '../stages/canonical-input';

/** Metadata fields retained by the session for canonical stage assembly. */
export interface ExtractionMetadataSnapshot {
	title: string;
	description: string;
	author: string;
	published: string;
	site: string;
	language: string;
	image: string;
}

/** Result of assembling the canonical stage metadata view for one attempt. */
export interface CanonicalStageMetadataAssembly {
	/** Closed-set stage metadata snapshot handed to the five stage ports. */
	readonly stageMetadata: CanonicalStageInputMetadata;
	/** Mutable holder the normalize stage writes cover-image upgrades into. */
	readonly coverImage: CoverImageUpgradeBridge;
	/**
	 * Historical in-place upgrade write-back: copies the bridge's current
	 * value onto the session's cached metadata snapshot. Must be invoked by
	 * the attempt owner after the orchestrated attempt returns (never on the
	 * error path), exactly where the historical code assigned it.
	 */
	commitCoverImageUpgrade(): void;
}

/**
 * Project the session's metadata snapshot into the canonical stage view and
 * arm the cover-image upgrade bridge. Pure projection + holder wiring; no
 * compatibility aliases, no second metadata contract.
 */
export function assembleCanonicalStageMetadata(
	metadata: ExtractionMetadataSnapshot,
): CanonicalStageMetadataAssembly {
	const stageMetadata: CanonicalStageInputMetadata = {
		title: metadata.title,
		description: metadata.description,
		author: metadata.author,
		published: metadata.published,
		site: metadata.site,
		language: metadata.language,
		image: metadata.image,
	};
	const coverImage: CoverImageUpgradeBridge = { current: metadata.image };
	return {
		stageMetadata,
		coverImage,
		commitCoverImageUpgrade: (): void => {
			metadata.image = coverImage.current;
		},
	};
}
