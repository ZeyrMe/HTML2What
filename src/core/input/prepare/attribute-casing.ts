/**
 * RFC-6201 Story D batch — input-preparation attribute casing.
 *
 * `normalizeAttributeCasing` migrated verbatim from the extraction session's
 * private `_normalizeAttributes` host helper. Behavior is unchanged: it
 * renames non-standard HTML attributes to their canonical lowercase forms —
 * React SSR outputs camelCase attributes like "srcSet" that some DOM parsers
 * (e.g. linkedom) preserve verbatim instead of lowercasing — before any
 * image processing reads them.
 *
 * Module constraints:
 * - No concrete DOM imports and no host globals; the element tree is the
 *   injected parameter.
 * - Pure DOM-injected strategy: no session state, no options, no logging.
 */

/** Non-standard attribute spellings and their canonical lowercase forms. */
const ATTRIBUTE_RENAMES: readonly (readonly [string, string])[] = [['srcSet', 'srcset']];

/** Elements whose non-standard attribute casing is normalized. */
const RENAME_TARGET_SELECTOR = 'img, source';

/**
 * Rename non-standard HTML attributes to their canonical lowercase forms.
 *
 * Runs over `img` and `source` elements under `body` (document order),
 * preserving attribute values verbatim. Re-running is a no-op: the renamed
 * source attribute no longer exists.
 */
export function normalizeAttributeCasing(body: Element): void {
	const renames: [string, string][] = ATTRIBUTE_RENAMES.map(([from, to]) => [from, to]);
	const elements = body.querySelectorAll(RENAME_TARGET_SELECTOR);
	for (const el of elements) {
		for (const [from, to] of renames) {
			// Match the stored attribute name exactly. Case-folding DOMs
			// (JSDOM) never store a camelCase attribute at all, and
			// case-insensitive lookups would match the canonical attribute
			// and churn (remove + re-add) it on every run.
			const attr = Array.from(el.attributes).find((a) => a.name === from);
			if (attr) {
				const value = attr.value;
				el.removeAttribute(from);
				el.setAttribute(to, value);
			}
		}
	}
}
