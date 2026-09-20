/**
 * RFC-3203 Story B — centralized, DOM-free URL security policy.
 *
 * Single source of truth for every URL-scheme decision in the engine:
 *
 * - {@link DANGEROUS_URL_SCHEMES} is the closed deny set shared by the whole
 *   pipeline (`javascript:`, `data:`, `blob:`, `vbscript:`, `file:`).
 * - {@link isDangerousUrl} keeps the legacy extraction-pipeline semantics
 *   (denylist + `data:image/` exception) and is re-exported by
 *   `src/utils/dom.ts` for backward compatibility.
 * - {@link isProfileAcceptableUrl} is the *whitelist* policy that guards the
 *   Profile boundary. It accepts exactly the same closed scheme set the
 *   runtime Profile validator enforces (`http`, `https`, `mailto`) plus
 *   scheme-less relative references; anything else — `tel:`, `ftp:`,
 *   `data:image/…`, unknown schemes — is rejected before it can enter a
 *   Profile, so admission and final validation can never disagree. Widening
 *   the set (e.g. to admit `tel:` links or inline `data:image` sources) must
 *   be an RFC decision that moves both layers together.
 *
 * Auditability: exported scheme collections are frozen tuples (arrays), not
 * Sets — `Object.freeze(new Set(...))` does not prevent `add`/`delete`, so a
 * frozen array plus helper predicates is the only genuinely immutable shape.
 * {@link PROFILE_SECURITY_POLICY} is a frozen, self-describing snapshot of
 * the policy levels for logging/auditing.
 *
 * Module constraints: pure string functions and frozen data only, with
 * module-private Sets used solely as internal lookup indexes that are never
 * exported. No DOM `lib` types, no concrete DOM implementations, no host
 * globals, no network, no module-level mutable state.
 */

/**
 * URL schemes that may never penetrate the Profile and are stripped by the
 * extraction pipeline regardless of context. `data:` and `blob:` smuggle a
 * whole document into one attribute, bypassing script and event-handler
 * stripping done elsewhere; `javascript:` and `vbscript:` execute script;
 * `file:` reaches the host filesystem.
 *
 * Frozen tuple (genuinely immutable — see module header); the private Set
 * below is only an internal membership index and is never exported.
 */
export const DANGEROUS_URL_SCHEMES: readonly string[] = Object.freeze(
	['blob', 'data', 'file', 'javascript', 'vbscript']
);

const DANGEROUS_URL_SCHEME_INDEX: ReadonlySet<string> = new Set(DANGEROUS_URL_SCHEMES);

/**
 * Scheme whitelist for Profile admission (canonicalizer and defined
 * fallback): scheme-less relative references plus exactly the schemes the
 * runtime Profile validator enforces. Everything else — including every
 * {@link DANGEROUS_URL_SCHEMES} entry, `tel:`, `ftp:`, `data:image/…`, and
 * unknown schemes — is rejected, so admission and final validation agree by
 * construction.
 */
export const PROFILE_LINK_URL_SCHEMES: readonly string[] = Object.freeze([
	'http',
	'https',
	'mailto'
]);

const PROFILE_LINK_URL_SCHEME_INDEX: ReadonlySet<string> = new Set(PROFILE_LINK_URL_SCHEMES);

/**
 * Scheme set enforced by the runtime Profile validator
 * (`dangerous-url` issues) and, by design, by Profile admission as well
 * ({@link isProfileAcceptableUrl}). Identical to
 * {@link PROFILE_LINK_URL_SCHEMES} but expressed with trailing colons to
 * match the validator's scheme extraction; both must move together.
 */
export const VALIDATOR_ALLOWED_URL_SCHEMES: readonly string[] = Object.freeze([
	'http:',
	'https:',
	'mailto:'
]);

/**
 * Scheme token shape after normalization. The WHATWG URL parser strips
 * ASCII tabs/newlines before scheme detection, so `java\nscript:` parses as a
 * scheme URL in browsers — normalization must remove those first.
 */
const URL_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.\-]*:/;

/** Whitespace and C0 control characters used to evade scheme matching. */
const URL_EVASION_CHARACTERS = /[\s\u0000-\u001F]+/g;

/**
 * Normalize a URL for scheme checks: strip every whitespace/control character
 * an attacker could use to evade matching (the WHATWG URL parser strips
 * ASCII tabs/newlines, so `java\nscript:` parses as a scheme URL in browsers
 * — and interior spaces/NULs must not smuggle past us either), then
 * lowercase.
 */
export function normalizeUrlForSchemeCheck(url: string): string {
	return url.replace(URL_EVASION_CHARACTERS, '').toLowerCase();
}

/**
 * Extract the lowercased scheme token (without colon) of a URL, or
 * `undefined` for relative references, anchors and malformed values.
 * Whitespace and control characters are stripped before matching so
 * `java\nscript:` cannot pass as scheme-less.
 */
export function extractUrlScheme(url: string): string | undefined {
	const match = URL_SCHEME_PATTERN.exec(normalizeUrlForSchemeCheck(url));
	if (match === null) return undefined;
	return match[0]?.slice(0, -1);
}

/** Is this scheme token (lowercase, colon-less) in the closed deny set? */
export function isDangerousScheme(scheme: string): boolean {
	return DANGEROUS_URL_SCHEME_INDEX.has(scheme);
}

/**
 * Is this a `data:image/…` URL? Inline images are the one benign use of
 * `data:`; every other media type can carry a document that executes script.
 */
export function isAllowedInlineDataImageUrl(url: string): boolean {
	return normalizeUrlForSchemeCheck(url).startsWith('data:image/');
}

/**
 * Check if a URL uses a dangerous protocol (javascript:, blob:, non-image
 * data:). Strips whitespace and control characters before checking.
 *
 * `data:` and `blob:` smuggle a whole document into an attribute, bypassing
 * the script and event-handler stripping done elsewhere. Inline images are
 * the one benign use of `data:`, so those are allowed and every other media
 * type is rejected. Relative URLs (no scheme) are always allowed.
 *
 * This is the legacy pipeline policy (RFC-3203 Story B moved it here from
 * `src/utils/dom.ts`, which re-exports it unchanged for compatibility).
 * Profile-boundary admission uses the stricter whitelist
 * {@link isProfileAcceptableUrl}.
 */
export function isDangerousUrl(url: string, allowInlineImage: boolean = true): boolean {
	const normalized = normalizeUrlForSchemeCheck(url);
	if (
		normalized.startsWith('javascript:') ||
		normalized.startsWith('blob:') ||
		normalized.startsWith('vbscript:') ||
		normalized.startsWith('file:')
	) {
		return true;
	}
	if (normalized.startsWith('data:')) {
		return !(allowInlineImage && isAllowedInlineDataImageUrl(url));
	}
	return false;
}

/**
 * Profile admission policy (RFC-3203 Story B): may this URL value enter a
 * Profile `href` (link) or `src` (image) field?
 *
 * Whitelist semantics — unlike the denylist {@link isDangerousUrl}, an
 * unrecognized scheme (e.g. `foo:`, `tel:`, `ftp:`, `data:image/…`) is
 * rejected too:
 * - scheme-less relative references and anchors are always acceptable;
 * - both `href` and `src` accept only {@link PROFILE_LINK_URL_SCHEMES} —
 *   exactly the set the runtime validator enforces, so a URL admitted here
 *   can never surface a `dangerous-url` validation issue downstream;
 * - every {@link DANGEROUS_URL_SCHEMES} entry is rejected unconditionally.
 *
 * Fail-closed normalization: all whitespace/control characters (including
 * interior ones, e.g. `java script:`, `java\u0000script:`) are stripped
 * before scheme detection, so an evasion payload can never be classified as
 * a scheme-less relative reference.
 */
export function isProfileAcceptableUrl(url: string, field: 'href' | 'src'): boolean {
	void field; // admission is field-independent today; kept for API stability
	const match = URL_SCHEME_PATTERN.exec(normalizeUrlForSchemeCheck(url));
	if (match === null) return true; // relative reference or anchor
	const scheme = match[0]?.slice(0, -1) ?? '';
	return PROFILE_LINK_URL_SCHEME_INDEX.has(scheme);
}

/** Profile fields that carry a URL and therefore follow admission policy. */
export type ProfileUrlField = 'href' | 'src';

/**
 * Frozen, self-describing snapshot of the URL security policy levels for
 * auditing: what is denied everywhere, what Profile admission allows, and
 * what the validator enforces as the final fail-closed gate. All levels are
 * frozen tuples; the admission and validator levels are identical by design.
 */
export const PROFILE_SECURITY_POLICY: Readonly<{
	/** RFC/engine anchor of this policy. */
	readonly source: 'rfc-3203-story-b';
	/** Schemes rejected pipeline-wide. */
	readonly dangerousSchemes: readonly string[];
	/** Schemes admissible in Profile `href`/`src` (colon-less). */
	readonly profileLinkSchemes: readonly string[];
	/** Scheme set enforced by the runtime validator (trailing colons) — identical to the admission set. */
	readonly validatorAllowedSchemes: readonly string[];
}> = Object.freeze({
	source: 'rfc-3203-story-b',
	dangerousSchemes: DANGEROUS_URL_SCHEMES,
	profileLinkSchemes: PROFILE_LINK_URL_SCHEMES,
	validatorAllowedSchemes: VALIDATOR_ALLOWED_URL_SCHEMES
});
