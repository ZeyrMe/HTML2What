/**
 * RFC-5204 Story A — behavior whitelist for the safe HTML serializer.
 *
 * The serializer rebuilds a *restricted* HTML fragment from a Profile; it
 * never replays the source DOM, so the elements and attributes it may emit
 * come from closed, reviewed tables here — the HTML-side projection of the
 * RFC-3201 behavior registry:
 *
 * - every `ProfileNodeKind` maps to exactly one canonical emittable element
 *   (`null` = transparent in fragment mode, i.e. the node renders its
 *   children directly; dynamic families for `heading` and `list` are named
 *   separately), mirroring each behavior's `htmlProjection.elements`
 *   contract (the projection lists source elements this behavior maps
 *   from/to; the serializer picks the single canonical target per kind);
 * - the only attributes any element may carry are the closed per-element
 *   sets below — `a`/`href`+`title`, `img`/`src`+`alt`+`title`,
 *   `code`/`data-language`, `math`/`display`, `aside`/`data-callout` —
 *   where every data attribute expresses a public Profile semantic field
 *   (`language`, `calloutKind`) and nothing else. Raw `class`,
 *   `style`, `srcdoc`, `on*` event handlers and arbitrary `data-*` have no
 *   entry in any table and therefore cannot reach the output;
 * - every element the serializer can ever emit is a member of
 *   {@link HTML_ELEMENT_WHITELIST}; the serializer's single tag-emission
 *   choke point re-checks membership at runtime so a table/switch drift
 *   fails closed instead of emitting an unwhitelisted tag.
 *
 * The module-boundary gate keeps `profile/*` type-only for exporters, so
 * the closed Profile kind set is mirrored here as a literal table pinned to
 * the imported type by a compile-time identity check (same pattern as
 * `exporters/contracts.ts`): if `ProfileNodeKind` gains or loses a member,
 * this file stops compiling until the mapping is reviewed.
 *
 * Module constraints (RFC-2301 exporter boundary):
 * - DOM-free, host-global-free, no module-level mutable state; `profile/*`
 *   referenced type-only; all tables frozen; the only failure mode is a
 *   module-load `RangeError` for a self-inconsistent table (a programming
 *   error, never a data error).
 */

import type { ProfileCalloutKind, ProfileNodeKind } from '../../profile/nodes';

/**
 * Closed set of HTML elements the safe serializer may emit. Everything the
 * serializer writes — including table structure (`thead`/`tbody`/`tr`/
 * `th`/`td`), neutral degradation containers (`div`/`span`) and the
 * heading/list dynamic families — must be a member of this list. No
 * `script`, `style`, `template`, `svg`, `iframe`, `object`, `form` or any
 * element with an execution or presentation surface.
 */
export const HTML_ELEMENT_WHITELIST: readonly string[] = Object.freeze([
	'a',
	'aside',
	'blockquote',
	'caption',
	'br',
	'code',
	'del',
	'details',
	'div',
	'em',
	'figcaption',
	'figure',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'hr',
	'img',
	'li',
	'math',
	'ol',
	'p',
	'pre',
	'source',
	'span',
	'strong',
	'sub',
	'sup',
	'summary',
	'table',
	'tbody',
	'td',
	'th',
	'thead',
	'tfoot',
	'tr',
	'ul',
	'video'
]);

const ELEMENT_INDEX: ReadonlySet<string> = new Set(HTML_ELEMENT_WHITELIST);

/** Fail-closed membership test for the closed element set. */
export function isWhitelistedElement(value: string): boolean {
	return ELEMENT_INDEX.has(value);
}

/**
 * Runtime mirror of the RFC-3101 `ProfileNodeKind` closed set (the
 * module-boundary gate allows `profile/nodes` type-only). Order matches the
 * union declaration order in `profile/nodes.ts`.
 */
const PROFILE_NODE_KINDS = Object.freeze([
	'text',
	'document',
	'unknownBlock',
	'unknownInline',
	'heading',
	'paragraph',
	'blockquote',
	'list',
	'listItem',
	'codeBlock',
	'mathBlock',
	'table',
	'figure',
	'callout',
	'media',
	'thematicBreak',
	'emphasis',
	'strong',
	'delete',
	'subscript',
	'superscript',
	'codeInline',
	'mathInline',
	'link',
	'image',
	'break',
	'footnoteRef'
] as const);

/** `true` exactly when `Mirror` and `Closed` are the identical union. */
type ClosedSetIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;

/** Fails to compile unless {@link PROFILE_NODE_KINDS} matches the type exactly. */
const KIND_SET_MATCHES_CLOSED_SET: ClosedSetIdentity<
	(typeof PROFILE_NODE_KINDS)[number],
	ProfileNodeKind
> = true;
void KIND_SET_MATCHES_CLOSED_SET;

/**
 * Canonical emittable element per Profile kind. `null` marks a kind the
 * serializer renders *transparently* (its children, not an element of its
 * own): `document` is the fragment root in Story A fragment mode, and
 * `text`/inline kinds are character data or inline markup, not block
 * elements. `heading` and `list` resolve dynamically through
 * {@link HEADING_ELEMENTS} / {@link LIST_ELEMENTS} (level / ordered flag).
 *
 * Every non-null entry must be in {@link HTML_ELEMENT_WHITELIST}; the
 * module-load self-check below enforces this for the static entries.
 */
const BLOCK_ELEMENT_BY_KIND: Readonly<Record<ProfileNodeKind, string | null>> =
	Object.freeze({
		text: null,
		document: null,
		unknownBlock: 'div',
		unknownInline: 'span',
		heading: null,
		paragraph: 'p',
		blockquote: 'blockquote',
		list: null,
		listItem: 'li',
		codeBlock: 'pre',
		mathBlock: 'math',
		table: 'table',
		figure: 'figure',
		media: 'video',
		callout: 'aside',
		thematicBreak: 'hr',
		emphasis: 'em',
		strong: 'strong',
		delete: 'del',
		subscript: 'sub',
		superscript: 'sup',
		codeInline: 'code',
		mathInline: 'math',
		link: 'a',
		image: 'img',
		break: 'br',
		footnoteRef: 'sup'
	});

/** Dynamic heading family (`h${level}`); index 0 = `h1`. */
export const HEADING_ELEMENTS: readonly string[] = Object.freeze([
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6'
]);

/** Dynamic list family: `ul` for unordered, `ol` for ordered. */
export const LIST_ELEMENTS: Readonly<{ ordered: string; unordered: string }> =
	Object.freeze({ ordered: 'ol', unordered: 'ul' });

/**
 * Closed per-element attribute whitelist. Only elements with a non-empty
 * list may carry attributes at all; the serializer's attribute emission
 * choke point rejects any name not present for the current element, so
 * `class`, `style`, `srcdoc`, `on*` and unlisted `data-*` can never
 * reach the output even if a Profile value is shaped to look like one.
 */
const ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> =
	Object.freeze({
		a: Object.freeze(['href', 'title', 'id']),
		span: Object.freeze(['id']),
		li: Object.freeze(['id']),
		td: Object.freeze(['rowspan', 'colspan']),
		th: Object.freeze(['rowspan', 'colspan']),
		ol: Object.freeze(['start']),
		img: Object.freeze(['alt', 'src', 'title']),
		aside: Object.freeze(['data-callout']),
		details: Object.freeze(['open']),
		code: Object.freeze(['data-language']),
		math: Object.freeze(['display']),
		video: Object.freeze(['controls', 'poster', 'src']),
		source: Object.freeze(['src', 'type'])
	});

const EMPTY_ATTRIBUTES: readonly string[] = Object.freeze([]);

/** Closed attribute set legal on one element (`[]` = no attributes). */
export function whitelistedAttributesFor(element: string): readonly string[] {
	return ELEMENT_ATTRIBUTES[element] ?? EMPTY_ATTRIBUTES;
}

/**
 * Closed set of elements that carry a URL attribute and its Profile field:
 * `a` re-validates `link.href`, `img` re-validates `image.src`, `video`
 * re-validates its `src` and each nested `source` re-validates its own
 * `src` through the engine-wide Profile URL admission policy
 * (`profile/security/url-policy`) at emission time. The `video` `poster`
 * URL is re-validated at emission as well (it is the element's second URL
 * attribute, so it is checked in the serializer next to the mapping).
 * No other element may carry a URL of any kind.
 */
const ELEMENT_URL_ATTRIBUTES: Readonly<Record<string, 'href' | 'src'>> =
	Object.freeze({
		a: 'href',
		img: 'src',
		video: 'src',
		source: 'src'
	});

/** The URL attribute one element carries, or `null` when it carries none. */
export function urlAttributeFor(element: string): 'href' | 'src' | null {
	return ELEMENT_URL_ATTRIBUTES[element] ?? null;
}

/**
 * Closed set of callout categories (mirrors the RFC-3101
 * `ProfileCalloutKind` union, which the gate allows only type-only); the
 * `data-callout` attribute value must be one of these, nothing else.
 */
export const CALLOUT_KINDS: readonly ProfileCalloutKind[] = Object.freeze([
	'note',
	'abstract',
	'summary',
	'tldr',
	'info',
	'todo',
	'tip',
	'hint',
	'important',
	'success',
	'check',
	'done',
	'question',
	'help',
	'faq',
	'warning',
	'caution',
	'attention',
	'failure',
	'fail',
	'missing',
	'danger',
	'error',
	'bug',
	'example',
	'quote',
	'cite'
]);

const CALLOUT_KIND_INDEX: ReadonlySet<string> = new Set(CALLOUT_KINDS);

/** Fail-closed membership test for the closed callout kind set. */
export function isCalloutKind(value: string): value is ProfileCalloutKind {
	return CALLOUT_KIND_INDEX.has(value);
}

/**
 * Closed value set for the `math`/`display` attribute: the serializer emits
 * only these two literals, mirroring the legacy cleaned-HTML `<math
 * display="block|inline">` baseline.
 */
export const MATH_DISPLAY_VALUES: readonly string[] = Object.freeze([
	'block',
	'inline'
]);

/**
 * Shape accepted for the `code`/`data-language` attribute value (the
 * Profile's public `language` field): the CommonMark-ish language-tag
 * alphabet. A value outside this shape is dropped (with a diagnostic)
 * rather than emitted — the attribute must stay queryable and closed.
 */
export const CODE_LANGUAGE_PATTERN = /^[a-z0-9+.#_-]+$/i;

// --- module-load self-checks (fail closed on table drift) ------------------

/**
 * Every statically mapped element — the per-kind table, the heading family
 * and the list family — must be a member of the closed element set, and the
 * dynamic families must be distinct. A violation means the reviewed tables
 * drifted apart: a programming error that fails at module load, not a data
 * error handled at render time.
 */
for (const [kind, element] of Object.entries(BLOCK_ELEMENT_BY_KIND)) {
	if (element !== null && !ELEMENT_INDEX.has(element)) {
		throw new RangeError(
			`html whitelist: kind '${kind}' maps to element '${element}' which is not in the HTML element whitelist`
		);
	}
}
for (const element of HEADING_ELEMENTS) {
	if (!ELEMENT_INDEX.has(element)) {
		throw new RangeError(
			`html whitelist: heading family element '${element}' is not in the HTML element whitelist`
		);
	}
}
if (
	!ELEMENT_INDEX.has(LIST_ELEMENTS.ordered) ||
	!ELEMENT_INDEX.has(LIST_ELEMENTS.unordered) ||
	LIST_ELEMENTS.ordered === LIST_ELEMENTS.unordered
) {
	throw new RangeError(
		`html whitelist: list family elements must be distinct whitelist members`
	);
}
for (const [element, attributes] of Object.entries(ELEMENT_ATTRIBUTES)) {
	if (!ELEMENT_INDEX.has(element)) {
		throw new RangeError(
			`html whitelist: attribute table names element '${element}' which is not in the HTML element whitelist`
		);
	}
}
for (const element of Object.keys(ELEMENT_URL_ATTRIBUTES)) {
	if (!ELEMENT_INDEX.has(element)) {
		throw new RangeError(
			`html whitelist: URL-attribute table names element '${element}' which is not in the HTML element whitelist`
		);
	}
}
