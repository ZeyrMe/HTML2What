import { countWords } from './utils';
import type { DocumentMetadata, MetadataClaim, MetadataClaimKey } from './profile/document';

/**
 * RFC-6201 Story D: the CLI frontmatter builder consumes the canonical
 * Document Profile metadata claims — not the legacy response type.
 */

/**
 * Pick the best non-null claim for one key: the highest-confidence claim,
 * ties keeping the profile's canonical (key, source, value) claim order.
 * Claims without a numeric `confidence` (provenance-cited) compete with
 * confidence `0` — mirrors the html exporter head-claim rule.
 */
export function pickMetadataClaim(
	claims: readonly MetadataClaim[],
	key: MetadataClaimKey,
): MetadataClaim | undefined {
	let best: MetadataClaim | undefined;
	for (const claim of claims) {
		if (claim.key !== key || claim.value === null) continue;
		if (best === undefined || (claim.confidence ?? 0) > (best.confidence ?? 0)) {
			best = claim;
		}
	}
	return best;
}

/** Resolve the winning string value for one metadata claim key (or null). */
export function resolveMetadataValue(
	claims: readonly MetadataClaim[],
	key: MetadataClaimKey,
): string | null {
	return pickMetadataClaim(claims, key)?.value ?? null;
}

// Count words, treating each CJK character as one word (mirrors countWords),
// and truncate the text once maxWords is exceeded.
function truncateWords(text: string, maxWords: number): string {
	let words = 0;
	let inWord = false;

	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		const isCJK = (
			(code >= 0x3040 && code <= 0x309f) ||
			(code >= 0x30a0 && code <= 0x30ff) ||
			(code >= 0x3400 && code <= 0x4dbf) ||
			(code >= 0x4e00 && code <= 0x9fff) ||
			(code >= 0xf900 && code <= 0xfaff) ||
			(code >= 0xac00 && code <= 0xd7af)
		);

		if (isCJK) {
			words++;
			inWord = false;
		} else if (code <= 32) {
			inWord = false;
		} else if (!inWord) {
			words++;
			inWord = true;
		}

		if (words > maxWords) {
			return text.slice(0, i).trimEnd() + '…';
		}
	}
	return text;
}

/**
 * Build a YAML frontmatter block ("---\n…\n---\n\n") from the canonical
 * Document Profile metadata claims. Emission order is the fixed
 * `FRONTMATTER_CLAIM_KEYS` order. `source:` is only emitted when a sourceUrl
 * is provided (CLI stdin/file input has no URL).
 */
export function buildFrontmatter(
	profile: { readonly metadata: DocumentMetadata },
	sourceUrl?: string,
): string {
	const lines: string[] = ['---'];

	// Escape a string for use as a YAML double-quoted value
	const esc = (s: string) => s.replace(/"/g, '\\"').replace(/\n/g, ' ');

	const value = (key: MetadataClaimKey): string | null =>
		resolveMetadataValue(profile.metadata.claims, key);

	const title = value('title');
	if (title) lines.push(`title: "${esc(title)}"`);
	const author = value('author');
	if (author) lines.push(`author: "${esc(author)}"`);
	const site = value('site');
	if (site) lines.push(`site: "${esc(site)}"`);
	const published = value('published');
	if (published) lines.push(`published: ${published}`);
	if (sourceUrl) lines.push(`source: "${sourceUrl}"`);
	const language = value('language');
	if (language) lines.push(`language: "${esc(language)}"`);
	const description = value('description');
	if (description) {
		const desc = countWords(description) > 300
			? truncateWords(description, 300)
			: description;
		lines.push(`description: "${esc(desc)}"`);
	}

	lines.push('---');
	return lines.join('\n') + '\n\n';
}
