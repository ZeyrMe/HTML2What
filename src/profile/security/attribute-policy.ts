/**
 * RFC-3203 Story B — Profile attribute/field whitelist policy.
 *
 * The Profile data contract accepts *semantic fields only* (safe `href` /
 * `src` / `alt` / `title`, verbatim code/math values, footnote references,
 * callout kinds). Arbitrary DOM attributes — `class`, `id`, `style`,
 * `data-*`, `on*` event handlers, `srcdoc` — must never penetrate a Profile:
 *
 * - structurally, the canonicalizer's DOM port (`dom-adapter.ts`) cannot
 *   express them;
 * - defensively, this module names the closed forbidden-key set and provides
 *   {@link findLeakedDomAttributeKeys}, a bounded JSON-shape walker used as a
 *   backstop over finished Profiles.
 *
 * Module constraints: pure functions over plain records, frozen data, no DOM
 * types, no host globals, no module-level mutable state.
 */

import { type ProfileUrlField } from './url-policy';

/**
 * Profile fields that carry a URL and the admission policy each uses.
 * Everything else in a Profile node is a semantic text field — never a raw
 * attribute.
 */
export const PROFILE_URL_FIELDS: Readonly<Record<ProfileUrlField, 'link' | 'image'>> =
	Object.freeze({ href: 'link', src: 'image' });

/**
 * Attribute keys that are DOM presentation/behavior surface and are
 * categorically forbidden in Profile output.
 *
 * `id` is deliberately not listed: Profile nodes and resource/footnote
 * collections legitimately carry engine-minted ids (`NodeId`, `FootnoteId`),
 * and a DOM `id` attribute can never cross the canonicalizer's port — the
 * port has no attribute access at all. `class`, `style` and `srcdoc` have no
 * Profile meaning whatsoever, so they are safe to forbid by key name.
 */
const FORBIDDEN_ATTRIBUTE_KEYS: ReadonlySet<string> = Object.freeze(
	new Set(['class', 'style', 'srcdoc'])
);

/** Attribute key shapes that are forbidden anywhere in a Profile. */
const FORBIDDEN_ATTRIBUTE_PATTERNS: readonly RegExp[] = Object.freeze([
	/^data-/i,
	/^on[a-z]+$/i
]);

/** Does this own-property key look like a leaked DOM attribute name? */
export function isLeakedDomAttributeKey(key: string): boolean {
	if (FORBIDDEN_ATTRIBUTE_KEYS.has(key)) return true;
	return FORBIDDEN_ATTRIBUTE_PATTERNS.some((pattern) => pattern.test(key));
}

/**
 * Bounded walk budget for the backstop scan. Profiles have their own node
 * limits in the validator; this cap only bounds the backstop itself so a
 * hostile pseudo-object cannot make the safety check the expensive part.
 */
const MAX_SCANNED_VALUES = 50_000;

/**
 * Find DOM-attribute-shaped keys anywhere in a plain (JSON-like) value.
 * Returns frozen `"path/key"` strings in deterministic traversal order; an
 * empty list means no arbitrary attributes leaked. Never throws, never
 * recurses into non-plain objects beyond arrays/records, and stops after
 * {@link MAX_SCANNED_VALUES} visited values.
 */
export function findLeakedDomAttributeKeys(value: unknown): readonly string[] {
	const found: string[] = [];
	const seen = new Set<unknown>();
	let visited = 0;

	const walk = (current: unknown, path: string): void => {
		if (visited >= MAX_SCANNED_VALUES) return;
		visited += 1;
		if (typeof current !== 'object' || current === null) return;
		if (seen.has(current)) return; // cycles in hostile pseudo-objects
		seen.add(current);
		if (Array.isArray(current)) {
			for (const [index, entry] of current.entries()) {
				if (visited >= MAX_SCANNED_VALUES) return;
				walk(entry, `${path}/${index}`);
			}
			return;
		}
		const record = current as Record<string, unknown>;
		for (const key of Object.keys(record).sort()) {
			if (visited >= MAX_SCANNED_VALUES) return;
			if (isLeakedDomAttributeKey(key)) {
				found.push(`${path}/${key}`);
			}
			walk(record[key], `${path}/${key}`);
		}
	};

	walk(value, '');
	return Object.freeze(found);
}
