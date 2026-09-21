/**
 * RFC-5102 Story B — deterministic YAML frontmatter from Profile metadata.
 *
 * The legacy frontmatter builder (`src/frontmatter.ts`) reads a full
 * `DefuddleResponse` — including page URL, domain and a word count computed
 * over the DOM. The Profile exporter cannot reach any of that: it sees only
 * the validated `DocumentProfile`'s metadata claims. This module is the
 * Profile-only replacement, enabled by `ExporterOptions.common.includeFrontmatter`:
 *
 * - Input: the profile's immutable, deterministically ordered claim list
 *   (`metadata.claims`, already sorted by key/source/value upstream).
 * - Output: a `---\n…\n---\n\n` YAML block, or the empty string when no
 *   claim carries a non-empty value.
 * - Deterministic: fixed key emission order, one line per key, and for a
 *   key with several claims the highest-confidence claim wins (ties break
 *   to the first claim in the profile's canonical order).
 * - Safe escaping: values are emitted as YAML double-quoted scalars with
 *   backslashes and double quotes escaped and newlines folded to spaces, so
 *   a claim value can never inject YAML structure.
 *
 * Module constraints (RFC-5102 / RFC-2301 boundary):
 * - No web-page base/head access, no DOM, no URL, no network: the profile's
 *   metadata claims are the only input.
 * - `profile/document` is referenced type-only (module-boundary gate).
 * - Pure function: no module state, no side effects.
 */

import type { DocumentProfile, MetadataClaim, MetadataClaimKey } from '../../../profile/document';

/**
 * Fixed key emission order. Mirrors the legacy `buildFrontmatter` order for
 * the keys a Profile carries (title, author, site, published, language,
 * description) and appends `image` — `source`/`domain`/`word_count` are not
 * Profile metadata claims and are therefore never emitted here.
 */
const FRONTMATTER_KEY_ORDER: readonly MetadataClaimKey[] = Object.freeze([
	'title',
	'author',
	'site',
	'published',
	'language',
	'description',
	'image'
]);

/** Escape one value as the body of a YAML double-quoted scalar. */
function escapeYamlDoubleQuoted(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

/**
 * Pick the claim rendered for one key: the highest confidence wins; ties
 * break to the first claim in the profile's canonical (deterministic) claim
 * order. Claims with null/empty values never win.
 */
function pickClaim(claims: readonly MetadataClaim[]): MetadataClaim | undefined {
	let best: MetadataClaim | undefined;
	for (const claim of claims) {
		if (typeof claim.value !== 'string' || claim.value.length === 0) continue;
		if (best === undefined) {
			best = claim;
			continue;
		}
		// `confidence` is undefined exactly when `provenanceRefs` carries the
		// claim's justification; treat that as 0 confidence for ranking.
		const claimConfidence = claim.confidence ?? 0;
		const bestConfidence = best.confidence ?? 0;
		if (claimConfidence > bestConfidence) best = claim;
	}
	return best;
}

/**
 * Build the frontmatter block for a validated profile. Returns the empty
 * string when no metadata key has a non-empty value, so the body output is
 * byte-identical with and without (empty) metadata.
 */
export function renderLegacyFrontmatter(profile: Readonly<DocumentProfile>): string {
	const lines: string[] = [];
	for (const key of FRONTMATTER_KEY_ORDER) {
		const claim = pickClaim(profile.metadata.claims.filter(claim => claim.key === key));
		if (claim === undefined) continue;
		const value = claim.value;
		if (value === null || value.length === 0) continue;
		lines.push(`${key}: "${escapeYamlDoubleQuoted(value)}"`);
	}
	if (lines.length === 0) return '';
	return `---\n${lines.join('\n')}\n---\n\n`;
}
