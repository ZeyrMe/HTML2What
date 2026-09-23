/**
 * RFC-2302 Story B — Pure legacy markdown render helpers: link formatting.
 *
 * String-expression logic extracted verbatim from the legacy
 * `createMarkdownContent` renderer (formerly `formatMarkdownLinkDestination`
 * and `formatMarkdownLinkTitle` in `src/markdown.ts`). These helpers describe
 * *how* the legacy markdown flavor renders a link destination and title, and
 * nothing else: the old `src/markdown.ts` entry delegates here so the
 * migrated logic stays byte-for-byte identical (see the Story A
 * characterization goldens).
 *
 * Module constraints:
 * - No imports at all: no DOM, URL, rules, stages, or source dependencies,
 *   and no host globals, so this module is portable to any environment.
 * - Pure functions only: no module state, no side effects; the same input
 *   always produces the same output.
 * - Behavior is frozen: do not "fix" formatting here without updating the
 *   RFC-2302 goldens — changes belong to a behavior RFC, not Story B.
 */

/**
 * Escape tag-like `<` openers for the legacy markdown flavor (issue #285).
 *
 * The single source of this rule, shared by the legacy DOM renderer
 * (`src/markdown.ts`, via its Turndown escape override) and the Profile
 * text policy (`legacy-markdown/profile/text-policy.ts`) so the two
 * renderers cannot drift. Only a `<` that opens an HTML tag — a name
 * directly followed by whitespace, `/` or `>` — is escaped, so email/URL
 * autolinks like `<a@b.com>` or `<https://x>` (with `@`/`:` after the
 * name) and comparisons like `a < b` stay intact.
 */
export function escapeLegacyTagOpeners(value: string): string {
	return value.replace(/<(?=\/?[A-Za-z][A-Za-z0-9-]*(?:\s|\/?>))/g, '\\<');
}

/**
 * Format a link destination for the legacy markdown flavor.
 *
 * A destination without whitespace only has its parentheses escaped; one with
 * whitespace (e.g. a custom app scheme like `myapp:open shared page`) is
 * wrapped in angle brackets with any `>` escaped so the destination stays a
 * single inline link target.
 */
export function formatLegacyLinkDestination(href: string): string {
	if (!/\s/.test(href)) return href.replace(/([()])/g, '\\$1');
	return `<${href.replace(/>/g, '\\>')}>`;
}

/**
 * Format an optional link title for the legacy markdown flavor, including the
 * leading space before the closing parenthesis. Returns an empty string for
 * `null`/empty titles; runs of newlines and surrounding whitespace collapse
 * to a single newline, and `"` is backslash-escaped.
 */
export function formatLegacyLinkTitle(title: string | null): string {
	if (!title) return '';
	return ` "${title.replace(/(\n+\s*)+/g, '\n').replace(/"/g, '\\"')}"`;
}
