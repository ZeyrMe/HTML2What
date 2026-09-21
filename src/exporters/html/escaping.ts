/**
 * RFC-5204 Story A — HTML escaping policy for the safe HTML serializer.
 *
 * The serializer never re-enters the DOM: it builds a restricted HTML
 * fragment from a Profile by string assembly, so every value that crosses
 * from Profile data into the output must be escaped here, at the point of
 * emission. Two contexts exist, and the escape sets differ:
 *
 * - `escapeHtmlText` — character data. `&` must run first (entity escaping
 *   composes); `<` and `>` close an open tag or start a bogus one. Quotes
 *   are legal in text and are left raw so the output stays minimal and
 *   stable.
 * - `escapeHtmlAttribute` — double-quoted attribute values. Everything the
 *   text escape does plus `"`, which otherwise terminates the attribute
 *   value and lets a Profile value inject new attributes (the same class
 *   of injection the legacy pipeline guards with `escapeHtml` at
 *   interpolation time, CLAUDE.md "Rules").
 *
 * Escaping runs over the *final* value only — the serializer applies it
 * exactly once per emitted value and never re-escapes an already-escaped
 * string, so `&amp;` in a Profile text value renders as a literal `&amp;`
 * (double-escaped), matching how the legacy DOM pipeline serialized values
 * it had not pre-escaped.
 *
 * Module constraints (RFC-2301 exporter boundary):
 * - DOM-free and import-free: no module specifiers at all — no DOM, URL,
 *   parser, source, rules or registry dependencies and no host globals.
 * - Pure functions only: no module state, no side effects; the same input
 *   always produces the same output.
 */

/** Text-context escape table; order matters — `&` first. */
const TEXT_ESCAPES: readonly (readonly [RegExp, string])[] = Object.freeze([
	[/&/g, '&amp;'],
	[/</g, '&lt;'],
	[/>/g, '&gt;']
] as const);

/** Attribute-context escape table; order matters — `&` first. */
const ATTRIBUTE_ESCAPES: readonly (readonly [RegExp, string])[] = Object.freeze([
	[/&/g, '&amp;'],
	[/"/g, '&quot;'],
	[/</g, '&lt;'],
	[/>/g, '&gt;']
] as const);

/**
 * Escape one Profile text value for character-data position. `&` → `&amp;`,
 * `<` → `&lt;`, `>` → `&gt;`. Nothing else is transformed: whitespace,
 * quotes and control characters pass through (the canonicalizer owns
 * whitespace policy).
 */
export function escapeHtmlText(value: string): string {
	let escaped = value;
	for (const [pattern, replacement] of TEXT_ESCAPES) {
		escaped = escaped.replace(pattern, replacement);
	}
	return escaped;
}

/**
 * Escape one Profile value for a double-quoted attribute position: the text
 * escapes plus `"` → `&quot;` so the value can never break out of its
 * attribute or introduce a new one.
 */
export function escapeHtmlAttribute(value: string): string {
	let escaped = value;
	for (const [pattern, replacement] of ATTRIBUTE_ESCAPES) {
		escaped = escaped.replace(pattern, replacement);
	}
	return escaped;
}
