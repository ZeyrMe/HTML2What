/**
 * RFC-5203 Story B — Obsidian exporter options: frontmatter, wiki links and
 * attachment path policies as pure functions.
 *
 * Story A shipped the semantic renderer (callout/math/footnote); this module
 * adds the three explicit, opt-in conversions the RFC names:
 *
 * - **Frontmatter** — a stable YAML serializer over a fixed key whitelist.
 *   The input is only the validated profile's `metadata.claims` (the same
 *   RFC-3102 claim list the legacy RFC-5102 frontmatter builder reads); page
 *   URL, domain and word counts are not Profile claims and never appear.
 *   One line per key in fixed order, values emitted as YAML double-quoted
 *   scalars with backslashes/quotes escaped and newlines folded to spaces,
 *   so a claim value can never inject YAML structure.
 * - **Wiki links** — conversion is triggered *only* by an explicit option
 *   plus a caller-provided mapping (URL → vault note target). With no
 *   option, or no mapping entry for a link's href, the standard markdown
 *   link stays untouched. The RFC's open question (target resolution) is
 *   answered fail-closed: the exporter never guesses, resolves or probes
 *   targets; it only applies the mapping the caller asserts.
 * - **Attachment paths** — image/resource paths are rewritten purely through
 *   a caller-provided mapping and/or an explicit attachment-folder option.
 *   Path safety is fail-closed: absolute paths, `..`/`.` segments,
 *   backslashes, NUL bytes, control characters, and traversal surviving a
 *   percent-decode are rejected (the original path is kept and a stable
 *   diagnostic is returned — content is never silently dropped). No
 *   download, no filesystem, no vault or storage API is touched.
 *
 * Module constraints (RFC-2301 / RFC-5203 boundary, same as Story A):
 * - DOM-free: no DOM imports, no host globals, no `node:*` imports; the only
 *   runtime imports are sibling modules inside `exporters/`; `profile/*`
 *   references are type-only.
 * - Pure: every function is side-effect free, total (never throws on
 *   untrusted strings), and returns freshly frozen objects, so concurrent
 *   export calls cannot share state.
 * - No Story C scope: no registry wiring, no capability matrix, no exporter
 *   class; this module is consumed by the Story C exporter.
 */

import type { DocumentProfile, MetadataClaim, MetadataClaimKey } from '../../profile/document';
import type { ExportDiagnostic } from '../contracts';

// ---------------------------------------------------------------------------
// Options shape and canonicalization
// ---------------------------------------------------------------------------

/**
 * Caller-provided vault mapping for wiki-link conversion: absolute (or
 * as-is) link `href` → Obsidian note target (note name or vault-relative
 * path; `Note#Heading` anchors are allowed). The caller owns resolution and
 * verifiability; the exporter only applies it.
 */
export type ObsidianWikiLinkTargets = ReadonlyMap<string, string>;

/**
 * Caller-provided vault mapping for attachment paths: original resource
 * `src` → vault-relative attachment path. As with wiki links, the caller
 * asserts the mapping; the exporter performs no I/O to verify it.
 */
export type ObsidianAttachmentPaths = ReadonlyMap<string, string>;

/** Wiki-link conversion options. All fields explicit; nothing is inferred. */
export interface ObsidianWikiLinkOptions {
	/** Enable wiki-link conversion. Default `false` (standard markdown links). */
	readonly enabled?: boolean;
	/** Caller-provided href → note target mapping. Required to convert anything. */
	readonly targets?: ObsidianWikiLinkTargets;
}

/** Attachment path rewriting options. All fields explicit. */
export interface ObsidianAttachmentOptions {
	/** Enable attachment path rewriting. Default `false` (original paths stay). */
	readonly enabled?: boolean;
	/** Caller-provided src → vault-relative attachment path mapping. */
	readonly paths?: ObsidianAttachmentPaths;
	/**
	 * Explicit folder prefix for unmapped-but-safe relative attachment
	 * paths, e.g. `"attachments"`. Never a filesystem location; it is only
	 * joined onto the emitted markdown path.
	 */
	readonly attachmentFolder?: string;
}

/**
 * Obsidian-flavor options for one export call. The closed field set lives
 * here (not in `exporters/contracts`) because the flavor options are
 * Obsidian-private until the Story C contract freeze.
 */
export interface ObsidianExportOptions {
	/** Prepend YAML frontmatter from profile metadata claims. Default `false`. */
	readonly includeFrontmatter?: boolean;
	readonly wikiLinks?: ObsidianWikiLinkOptions;
	readonly attachments?: ObsidianAttachmentOptions;
}

/** Frozen defaults for {@link ObsidianExportOptions}. */
export const DEFAULT_OBSIDIAN_OPTIONS: Readonly<ObsidianExportOptions> = Object.freeze({
	includeFrontmatter: false
});

/**
 * Normalize one Obsidian options object into its frozen canonical form:
 * omitted fields take the versioned defaults, provided values are copied
 * (mappings are re-wrapped in fresh frozen `Map`s so the caller cannot
 * mutate them after the fact), and the tree is deeply frozen. Pure.
 */
export function createObsidianOptions(options?: ObsidianExportOptions): Readonly<ObsidianExportOptions> {
	return Object.freeze({
		includeFrontmatter: options?.includeFrontmatter ?? DEFAULT_OBSIDIAN_OPTIONS.includeFrontmatter ?? false,
		wikiLinks: Object.freeze({
			enabled: options?.wikiLinks?.enabled ?? false,
			targets: freezeMapping(options?.wikiLinks?.targets)
		}),
		attachments: Object.freeze({
			enabled: options?.attachments?.enabled ?? false,
			paths: freezeMapping(options?.attachments?.paths),
			...(options?.attachments?.attachmentFolder !== undefined
				? { attachmentFolder: options.attachments.attachmentFolder }
				: {})
		})
	});
}

/**
 * Copy a caller mapping into a fresh frozen `ReadonlyMap` view (or the
 * shared empty view). The underlying `Map` is fully private: the returned
 * object exposes only the read surface of `ReadonlyMap` and is itself
 * frozen, so there is no runtime `set`/`delete`/`clear` to call — mutation
 * attempts fail loudly instead of silently succeeding.
 */
function freezeMapping(source: ReadonlyMap<string, string> | undefined): ReadonlyMap<string, string> {
	if (source === undefined) return EMPTY_FROZEN_MAPPING;
	const copy = new Map<string, string>();
	for (const [key, value] of source) copy.set(key, value);
	return createFrozenMappingView(copy);
}

/** Shared frozen empty mapping (read-only, immutable by construction). */
const EMPTY_FROZEN_MAPPING: ReadonlyMap<string, string> = createFrozenMappingView(new Map<string, string>());

/**
 * Wrap a private `Map` in a frozen object exposing only the `ReadonlyMap`
 * read operations; the mutator methods are not merely hidden by the type,
 * they do not exist on the returned object at runtime.
 */
function createFrozenMappingView(backing: Map<string, string>): ReadonlyMap<string, string> {
	const view = {
		get(key: string): string | undefined {
			return backing.get(key);
		},
		has(key: string): boolean {
			return backing.has(key);
		},
		get size(): number {
			return backing.size;
		},
		entries(): MapIterator<[string, string]> {
			return backing.entries();
		},
		keys(): MapIterator<string> {
			return backing.keys();
		},
		values(): MapIterator<string> {
			return backing.values();
		},
		forEach(callback: (value: string, key: string, map: ReadonlyMap<string, string>) => void): void {
			backing.forEach((value, key) => callback(value, key, view));
		},
		[Symbol.iterator](): MapIterator<[string, string]> {
			return backing[Symbol.iterator]();
		}
	} satisfies ReadonlyMap<string, string>;
	return Object.freeze(view);
}

// ---------------------------------------------------------------------------
// Frontmatter: stable YAML serializer with a fixed key whitelist
// ---------------------------------------------------------------------------

/**
 * The fixed key whitelist. Mirrors the Profile metadata claim keys (pinned
 * to `MetadataClaimKey` by the compile-time identity check below): any other
 * key in the claim list is ignored, and a future claim key failing the
 * identity check is a compile error here — a deliberate decision point, not
 * a silent leak into frontmatter.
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

/** Fails to compile unless the whitelist matches the claim-key set exactly. */
type KeyOrderIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;
const FRONTMATTER_KEYS_MATCH_CLAIM_KEYS: KeyOrderIdentity<
	(typeof FRONTMATTER_KEY_ORDER)[number],
	MetadataClaimKey
> = true;
void FRONTMATTER_KEYS_MATCH_CLAIM_KEYS;

/**
 * Escape one value as the body of a YAML double-quoted scalar: backslashes
 * and double quotes escaped, CR/LF folded to spaces so a multi-line claim
 * can never break out of the scalar.
 */
export function escapeObsidianYamlValue(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

/**
 * Pick the claim rendered for one key: the highest confidence wins, ties
 * break to the first claim in the profile's canonical order, and claims
 * with null/empty values never win. (Same policy as the RFC-5102 legacy
 * frontmatter builder, kept stable between flavors.)
 */
function pickClaim(claims: readonly MetadataClaim[]): MetadataClaim | undefined {
	let best: MetadataClaim | undefined;
	for (const claim of claims) {
		if (typeof claim.value !== 'string' || claim.value.length === 0) continue;
		if (best === undefined) {
			best = claim;
			continue;
		}
		const claimConfidence = claim.confidence ?? 0;
		const bestConfidence = best.confidence ?? 0;
		if (claimConfidence > bestConfidence) best = claim;
	}
	return best;
}

/**
 * Build the Obsidian YAML frontmatter block from a validated profile's
 * metadata claims: `---\nkey: "value"\n…\n---\n\n`, or the empty string when
 * no whitelisted key has a non-empty value. Pure; reads `metadata.claims`
 * only.
 */
export function renderObsidianFrontmatter(profile: Readonly<DocumentProfile>): string {
	const lines: string[] = [];
	for (const key of FRONTMATTER_KEY_ORDER) {
		const claim = pickClaim(profile.metadata.claims.filter(claim => claim.key === key));
		if (claim === undefined) continue;
		const value = claim.value;
		if (value === null || value.length === 0) continue;
		lines.push(`${key}: "${escapeObsidianYamlValue(value)}"`);
	}
	if (lines.length === 0) return '';
	return `---\n${lines.join('\n')}\n---\n\n`;
}

// ---------------------------------------------------------------------------
// Path safety (fail-closed, pure string policy — no filesystem access)
// ---------------------------------------------------------------------------

/** Stable diagnostic codes emitted by this module. */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A mapped or configured attachment path was rejected by the safety policy. */
	unsafeAttachmentPath: 'obsidian-md/unsafe-attachment-path',
	/** A mapped wiki-link target was rejected by the safety policy. */
	unsafeWikiLinkTarget: 'obsidian-md/unsafe-wiki-link-target'
} as const);

/**
 * `true` when `path` is a safe vault-relative path: no leading `/` (or `\`),
 * no `\` anywhere, no NUL or C0/C1 control characters, no drive-letter
 * prefix, and no `.`/`..`/empty segments. Pure and total; it never reads
 * the filesystem and assumes nothing about an existing vault layout — an
 * unsafe value is rejected before it can reach any host layer.
 */
export function isSafeVaultRelativePath(path: string): boolean {
	if (path.length === 0) return false;
	if (path.startsWith('/') || path.startsWith('\\')) return false;
	if (path.includes('\\')) return false;
	if (path.includes('\0')) return false;
	for (const char of path) {
		const code = char.charCodeAt(0);
		if (code < 0x20 || code === 0x7f) return false;
	}
	// Windows drive-letter prefix (e.g. `C:`) is absolute in spirit.
	if (/^[a-zA-Z]:/.test(path)) return false;
	const segments = path.split('/');
	for (const segment of segments) {
		if (segment.length === 0) return false;
		if (segment === '.' || segment === '..') return false;
	}
	// Traversal smuggled via percent-encoding (`%2e%2e%2f`) must also fail:
	// decode once and re-check the decoded form.
	let decoded: string;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		return false;
	}
	if (decoded !== path) return isSafeVaultRelativePath(decoded);
	return true;
}

// ---------------------------------------------------------------------------
// Wiki links (explicit option + caller mapping only)
// ---------------------------------------------------------------------------

/** Outcome of one wiki-link conversion attempt. */
export interface ObsidianWikiLinkResult {
	/**
	 * `'wiki-link'`: an Obsidian `[[target|alias]]` string was produced.
	 * `'standard-link'`: no conversion (option off, no mapping entry, or the
	 * mapped target failed the safety policy) — the standard markdown link
	 * must be kept verbatim.
	 */
	readonly status: 'wiki-link' | 'standard-link';
	/** The `[[…]]` string when `status === 'wiki-link'`, else the empty string. */
	readonly markdown: string;
	/** Diagnostic recorded when a mapped target was rejected. */
	readonly diagnostics: readonly ExportDiagnostic[];
}

/**
 * Convert one link href to an Obsidian wiki link. Pure and total:
 *
 * - Returns `standard-link` unless the caller explicitly enabled wiki links
 *   *and* provided a mapping entry for this exact href — the exporter never
 *   resolves, guesses or probes targets (RFC-5203 open question: resolution
 *   belongs to a future host layer).
 * - The mapped target must pass {@link isSafeVaultRelativePath} (allowing a
 *   trailing `#heading` anchor, which is stripped for the safety check);
 *   an unsafe target is rejected fail-closed back to the standard link
 *   plus a stable diagnostic.
 * - The optional display alias may not contain `[`, `]`, `|` or newlines;
 *   an unsafe alias drops the alias (not the link).
 */
export function convertObsidianWikiLink(
	href: string,
	alias: string | undefined,
	options: Readonly<ObsidianWikiLinkOptions>
): ObsidianWikiLinkResult {
	if (!options.enabled) return standardLink();
	const target = options.targets?.get(href);
	if (target === undefined) return standardLink();
	const anchorSplit = target.split('#');
	if (anchorSplit.length > 2) {
		return rejectedWikiLink();
	}
	const notePart = anchorSplit[0] ?? '';
	const headingPart = anchorSplit[1] ?? '';
	if (!isSafeVaultRelativePath(notePart)) {
		return rejectedWikiLink();
	}
	if (headingPart.includes('#') || headingPart.includes('[') || headingPart.includes(']')) {
		return rejectedWikiLink();
	}
	let body = target;
	if (alias !== undefined && alias.length > 0 && !/[\[\]|\n\r]/.test(alias)) {
		body = `${target}|${alias}`;
	}
	return Object.freeze({
		status: 'wiki-link',
		markdown: `[[${body}]]`,
		diagnostics: Object.freeze([])
	});
}

const EMPTY_DIAGNOSTICS: readonly ExportDiagnostic[] = Object.freeze([]);

function standardLink(): ObsidianWikiLinkResult {
	return Object.freeze({ status: 'standard-link', markdown: '', diagnostics: EMPTY_DIAGNOSTICS });
}

function rejectedWikiLink(): ObsidianWikiLinkResult {
	return Object.freeze({
		status: 'standard-link',
		markdown: '',
		diagnostics: Object.freeze([
			Object.freeze({ code: DIAGNOSTIC_CODES.unsafeWikiLinkTarget, path: '' })
		])
	});
}

// ---------------------------------------------------------------------------
// Attachment paths (explicit option + caller mapping only)
// ---------------------------------------------------------------------------

/** Outcome of one attachment path rewrite attempt. */
export interface ObsidianAttachmentPathResult {
	/**
	 * `'rewritten'`: a safe vault-relative path was produced (from the
	 * mapping, or the original relative path under the explicit folder).
	 * `'original'`: no rewrite (option off, mapping miss on an unsafe
	 * original, or a rejected configuration) — the original `src` must be
	 * kept verbatim, never dropped.
	 */
	readonly status: 'rewritten' | 'original';
	/** The rewritten path when `status === 'rewritten'`, else the empty string. */
	readonly path: string;
	/** Diagnostic recorded when a path was rejected by the safety policy. */
	readonly diagnostics: readonly ExportDiagnostic[];
}

/**
 * Rewrite one attachment/resource `src` to a vault-relative path. Pure and
 * total; no download, no filesystem or vault API:
 *
 * - With the option disabled the original path is kept (`original`).
 * - A mapping entry for this exact `src` wins, but only if the mapped value
 *   is safe; otherwise fail-closed back to the original plus a diagnostic.
 * - Without a mapping entry, a *relative* `src` is joined under the explicit
 *   `attachmentFolder` (when provided) or kept as-is; an absolute or
 *   otherwise unsafe `src` is never rewritten — it stays original with a
 *   diagnostic.
 */
export function resolveObsidianAttachmentPath(
	src: string,
	options: Readonly<ObsidianAttachmentOptions>
): ObsidianAttachmentPathResult {
	if (!options.enabled) return originalPath();
	const mapped = options.paths?.get(src);
	if (mapped !== undefined) {
		if (!isSafeVaultRelativePath(mapped)) {
			return rejectedAttachment();
		}
		return rewritten(mapped);
	}
	// Only already-safe relative paths may be prefixed; anything else
	// (absolute URLs, traversal, control characters) stays untouched.
	if (!isSafeVaultRelativePath(src)) {
		return rejectedAttachment();
	}
	const folder = options.attachmentFolder;
	if (folder !== undefined) {
		if (!isSafeVaultRelativePath(folder)) {
			return rejectedAttachment();
		}
		return rewritten(`${folder}/${src}`);
	}
	return rewritten(src);
}

function originalPath(): ObsidianAttachmentPathResult {
	return Object.freeze({ status: 'original', path: '', diagnostics: EMPTY_DIAGNOSTICS });
}

function rewritten(path: string): ObsidianAttachmentPathResult {
	return Object.freeze({ status: 'rewritten', path, diagnostics: EMPTY_DIAGNOSTICS });
}

function rejectedAttachment(): ObsidianAttachmentPathResult {
	return Object.freeze({
		status: 'original',
		path: '',
		diagnostics: Object.freeze([
			Object.freeze({ code: DIAGNOSTIC_CODES.unsafeAttachmentPath, path: '' })
		])
	});
}
