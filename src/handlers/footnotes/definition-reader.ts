/**
 * RFC-6201 — footnote definition reader.
 *
 * Read-only scan of one working-subtree `DomElement` (RFC-4201 port) that
 * locates footnote definitions and definition container roots:
 * - list items inside recognized footnote lists (`ol.footnotes`,
 *   `ol.references`, `div.footnote ol`, WordPress/footnote-plugin wrappers);
 * - external labeled definitions — elements whose own `id` /
 *   `data-footnote-id` matches the footnote definition id vocabulary,
 *   wherever they sit relative to the body content;
 * - hidden definitions (`hidden`, `aria-hidden="true"`, inline
 *   `display:none`/`visibility:hidden`) that hidden-element removal would
 *   otherwise delete;
 * - Tufte/Org-Mode sidenote bodies (`span.sidenote`, `div.footnote`).
 * It also records definition-side backlinks (`role="doc-backlink"`,
 * `a.footnum`, `#fnref:…` fragments) so the recover handler can strip their
 * display glyphs from recovered semantics.
 *
 * Canonical reader contract guards:
 * - Read-only: no mutation, no adapter writes, no concrete
 *   linkedom/JSDOM/browser types, no host globals. Repeatable over the
 *   same snapshot.
 * - The normalize-stage DOM implementation
 *   (`src/stages/normalize/footnotes.ts`) is a
 *   behavior-coverage reference only; nothing is copied from it — this
 *   module sees only the structural `DomElement` port (no `querySelector`,
 *   no live collections, no computed styles; hiddenness is attribute-only).
 * - Linking refs to definitions, protection, and diagnostics are the
 *   recover handler's job, not the reader's.
 * - `pre`/`code` subtrees are protected and never scanned.
 * - Fail-closed: non-element input and oversized subtrees return
 *   structured errors; never throws.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import { MAX_FOOTNOTE_EVIDENCE_NODES } from './evidence-reader';
import type {
	FootnoteBacklinkEvidence,
	FootnoteDefinitionEvidence,
	FootnoteDefinitionKind,
	FootnoteDefinitionRootEvidence,
	FootnoteDefinitionRootKind,
	FootnoteDefinitionScanResult,
} from './definition-contracts';

/** Maximum retained definition label length. */
const MAX_LABEL_LENGTH = 16;

// ---------------------------------------------------------------------------
// Closed vocabularies (structural evidence only)
// ---------------------------------------------------------------------------

/**
 * Own-`id`/`data-footnote-id` prefixes that mark a footnote definition
 * (as opposed to `fnref`-shaped reference ids, which the reference
 * reader covers and
 * which are excluded explicitly below).
 */
const DEFINITION_ID_RE =
	/^(fn:?|fnd|fnote|footnotes?-|footnote:|_?ftn\d?_?|cite_note-|endnotes?-|sdfootnote|sn:?|userdef-footnote)/i;

/** Reference-shaped ids (`fnref…`) never mark definitions. */
const REFERENCE_ID_RE =
	/^(_?ftnref|_?ftnt_ref|fnref:?|fnr|footnoteref-|footnote-ref-|footnote-anchor-|ref-link)/i;

/** Class tokens identifying definition container roots (lists/sections). */
const ROOT_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'footnotes',
	'footnotes-list',
	'footnotes-footer',
	'footnote-definitions',
	'footnotes-segment',
	'easy-footnotes-wrapper',
	'article-references',
	'references',
	'ltx_biblist',
	'endnotes',
]);

/** Roles identifying definition container roots. */
const ROOT_ROLES: ReadonlySet<string> = new Set([
	'doc-endnotes',
	'doc-footnotes',
	'doc-bibliography',
]);

/** Class tokens identifying a single definition item/body. */
const DEFINITION_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'footnote-item',
	'footnotes-item',
	'footnote-definition',
	'footnote',
	'footnotes-segment',
	'sidenote',
	'ltx_note',
	'endnote',
]);

/** Class tokens identifying a definition body only on `span`/`div`. */
const SIDENOTE_BODY_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'sidenote',
	'footnote-content',
	'footnote-body',
]);

/** Backlink roles/classes (mirrors the reference-reader backlink vocabulary). */
const BACKLINK_ROLES: ReadonlySet<string> = new Set(['doc-backlink']);
const BACKLINK_CLASS_TOKENS: ReadonlySet<string> = new Set([
	'footnum',
	'backlink',
	'reversefootnote',
]);

/** Backlink-shaped href fragments (`#fnref:1`, `#cite_ref-…`, `#_ftnrefN`). */
const BACKLINK_FRAGMENT_RE = /^(_ftnref|fnref:?|fnr[\d._-]|ftnt_ref|footnoteref-|cite_ref)/;

/** Inline hiddenness patterns (the port has no computed styles). */
const HIDDEN_STYLE_RE = /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

/** Definition label: leading digits with optional wrappers ("1.", "[2]"). */
const DEFINITION_LABEL_RE = /^\[?\(?(\d{1,4})\)?\]?\s*\.?/;

/** Tag names whose subtrees are protected from footnote scanning. */
const PROTECTED_TAGS: ReadonlySet<string> = new Set(['pre', 'code', 'script', 'style']);

// ---------------------------------------------------------------------------
// Key normalization (shared linkage semantics with the reference reader)
// ---------------------------------------------------------------------------

/**
 * Normalize a linkage key (definition id, href fragment, data-attr value)
 * into the shared join space: lowercase, known footnote prefixes stripped,
 * separator punctuation removed. `fn:1`, `fn1`, `footnote-1` and
 * `cite_note-1` all normalize to `1`, which is exactly the linkage the
 * recover handler
 * needs; non-prefixed keys (Substack uuids, arXiv ids) pass through
 * punctuation-stripped.
 */
export function normalizeFootnoteKey(key: string): string {
	let normalized = key.trim().toLowerCase();
	normalized = normalized.replace(
		/^(?:fn:?|fnd|fnote:?|footnotes?:|footnotes?-|_?ftn\d?_?|cite_note-|endnotes?-|fnref:?|footnoteref-|footnote-ref-|_?ftnref|_?ftnt_ref|fnr?|sn:?)/,
		'',
	);
	return normalized.replace(/[:\-_.\s]/g, '');
}

// ---------------------------------------------------------------------------
// Small structural helpers (pure)
// ---------------------------------------------------------------------------

function isElementNode(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

function isDomElementValue(value: unknown): value is DomElement {
	if (typeof value !== 'object' || value === null) return false;
	return (value as { readonly nodeKind?: unknown }).nodeKind === 'element';
}

function attr(element: DomElement, name: string): string | undefined {
	const value = element.attributes[name];
	return value === undefined || value === '' ? undefined : value;
}

function classTokens(element: DomElement): readonly string[] {
	const raw = attr(element, 'class');
	if (raw === undefined) return [];
	return raw.trim().split(/\s+/);
}

function hasClassToken(element: DomElement, tokens: ReadonlySet<string>): boolean {
	return classTokens(element).some(token => tokens.has(token));
}

/** Attribute-only hiddenness (no computed styles exist on the port). */
function isHiddenByAttributes(element: DomElement): boolean {
	if (element.attributes['hidden'] !== undefined) return true;
	if (attr(element, 'aria-hidden') === 'true') return true;
	const style = attr(element, 'style');
	if (style !== undefined && HIDDEN_STYLE_RE.test(style)) return true;
	return false;
}

/** Whether any ancestor within the subtree is a recognized footnote list. */
function insideDefinitionListRoot(element: DomElement): boolean {
	let current = element.parent;
	while (current !== null) {
		if (definitionRootKind(current) === 'list') return true;
		current = current.parent;
	}
	return false;
}

/** Whether any ancestor within the subtree is attribute-hidden. */
function insideHiddenAncestor(element: DomElement): boolean {
	let current = element.parent;
	while (current !== null) {
		if (isHiddenByAttributes(current)) return true;
		current = current.parent;
	}
	return false;
}

function hrefFragment(element: DomElement): string | undefined {
	const href = attr(element, 'href');
	if (href === undefined || !href.includes('#')) return undefined;
	const fragment = href.split('#').pop();
	if (fragment === undefined || fragment === '') return undefined;
	return fragment.toLowerCase();
}

function isBacklinkElement(element: DomElement): boolean {
	const role = attr(element, 'role');
	if (role !== undefined && BACKLINK_ROLES.has(role)) return true;
	if (hasClassToken(element, BACKLINK_CLASS_TOKENS)) return true;
	const fragment = hrefFragment(element);
	return fragment !== undefined && BACKLINK_FRAGMENT_RE.test(fragment);
}

/** Extract the backlink's referenced-marker key from its fragment. */
function backlinkRefKey(element: DomElement): string {
	const fragment = hrefFragment(element);
	if (fragment === undefined) return '';
	return normalizeFootnoteKey(fragment);
}

/** Trimmed, bounded definition label (leading digits). */
function definitionLabel(element: DomElement): string {
	const collapsed = element.textContent.replace(/\s+/g, ' ').trim();
	const match = DEFINITION_LABEL_RE.exec(collapsed);
	const digits = match?.[1];
	if (digits === undefined) return '';
	return digits.length <= MAX_LABEL_LENGTH ? digits : '';
}

/** The definition's raw linkage id: own id first, then `data-footnote-id`. */
function rawDefinitionId(element: DomElement): string {
	const id = attr(element, 'id');
	if (id !== undefined) return id;
	const dataId = attr(element, 'data-footnote-id');
	if (dataId !== undefined) return dataId;
	return '';
}

// ---------------------------------------------------------------------------
// Recognition predicates
// ---------------------------------------------------------------------------

/** Whether the element looks like a definition container root. */
function definitionRootKind(element: DomElement): FootnoteDefinitionRootKind | undefined {
	const tag = element.tagName;
	const role = attr(element, 'role');
	if (role !== undefined && ROOT_ROLES.has(role)) return 'section';
	if ((tag === 'ol' || tag === 'ul') && hasClassToken(element, ROOT_CLASS_TOKENS)) {
		return 'list';
	}
	if (tag === 'section' || tag === 'div' || tag === 'aside') {
		if (attr(element, 'id') === 'footnotes') return 'section';
		if (hasClassToken(element, ROOT_CLASS_TOKENS)) return 'section';
	}
	if (hasClassToken(element, SIDENOTE_BODY_CLASS_TOKENS) && tag === 'span') {
		return 'sidenote';
	}
	return undefined;
}

/**
 * Whether the element itself is one definition (not a container). Roots
 * that carry a definition-shaped id (`div.footnote-definition`,
 * `div.footnote[data-component-name=…]`) count as definitions too.
 */
function definitionKind(element: DomElement): FootnoteDefinitionKind | undefined {
	const role = attr(element, 'role');
	const id = rawDefinitionId(element);
	// Reference-shaped ids (`fnref:1`) mark markers, never definitions;
	// role-typed definitions are exempt from the id guard.
	const idShaped =
		id !== '' &&
		!REFERENCE_ID_RE.test(id) &&
		(DEFINITION_ID_RE.test(id) ||
			role === 'doc-footnote' ||
			role === 'doc-endnote');

	const hidden = isHiddenByAttributes(element) || insideHiddenAncestor(element);

	// Tufte sidenote bodies: `span.sidenote` / `span.footnote-content` are
	// the definition paired with a `label.footref`/`span.sidenote-number`
	// marker; the id is optional (digit/order matching covers the rest).
	const sidenoteBody =
		element.tagName === 'span' && hasClassToken(element, SIDENOTE_BODY_CLASS_TOKENS);
	if (sidenoteBody) return 'sidenote';

	if (role === 'doc-footnote' || role === 'doc-endnote') {
		return hidden ? 'hidden' : 'labeled';
	}
	if (element.tagName === 'li' && (idShaped || insideDefinitionListRoot(element))) {
		// Items inside a recognized footnote list are definitions even
		// without own ids; loose items need a definition-shaped id.
		return hidden ? 'hidden' : 'list-item';
	}
	if (idShaped) {
		return hidden ? 'hidden' : 'labeled';
	}
	if (element.tagName === 'p' && hasClassToken(element, DEFINITION_CLASS_TOKENS)) {
		return hidden ? 'hidden' : 'labeled';
	}
	// `div.footnote-definition` / Substack `div.footnote` bodies are
	// definitions only when they do not wrap a footnote list (a wrapping
	// `div.footnote ol` container is a root, not a definition).
	if (element.tagName === 'div' && hasClassToken(element, DEFINITION_CLASS_TOKENS)) {
		const wrapsList = element.childNodes.some(
			child =>
				child.nodeKind === 'element' &&
				(child.tagName === 'ol' || child.tagName === 'ul'),
		);
		if (!wrapsList) return hidden ? 'hidden' : 'labeled';
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/**
 * Read footnote definition evidence from one subtree through the RFC-4201
 * port. Read-only and repeatable. Definitions carry a normalized linkage
 * key (`definitionKey`) joinable with the reference reader's
 * `candidateId` via `normalizeFootnoteKey`; backlinks inside definitions
 * are recorded for later glyph removal. Nothing is moved, marked, or
 * protected — that is the recover handler's job.
 */
export function readFootnoteDefinitions(input: unknown): FootnoteDefinitionScanResult {
	if (!isDomElementValue(input)) {
		return {
			ok: false,
			error: {
				code: 'not-an-element',
				message: 'footnote definition reader expects a DomElement',
			},
		};
	}
	const root: DomElement = input;

	const definitions: FootnoteDefinitionEvidence[] = [];
	const roots: FootnoteDefinitionRootEvidence[] = [];
	const budget = { visited: 0 };

	/** Collect backlinks inside one definition subtree (bounded). */
	const collectBacklinks = (definition: DomElement): FootnoteBacklinkEvidence[] => {
		const backlinks: FootnoteBacklinkEvidence[] = [];
		const stack: DomElement[] = [definition];
		while (stack.length > 0) {
			const current = stack.pop();
			if (current === undefined) continue;
			budget.visited += 1;
			if (budget.visited > MAX_FOOTNOTE_EVIDENCE_NODES) return backlinks;
			if (current !== definition && isBacklinkElement(current) && current.tagName === 'a') {
				backlinks.push({ element: current, refKey: backlinkRefKey(current) });
				continue; // nested anchors inside a backlink merge into it
			}
			for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
				const child = current.childNodes[i];
				if (child !== undefined && isElementNode(child)) stack.push(child);
			}
		}
		return backlinks;
	};

	// Explicit pre-order document-order walk (stack with reversed push).
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		budget.visited += 1;
		if (budget.visited > MAX_FOOTNOTE_EVIDENCE_NODES) {
			return {
				ok: false,
				error: {
					code: 'too-large',
					message: `footnote definition reader exceeded ${MAX_FOOTNOTE_EVIDENCE_NODES} nodes`,
				},
			};
		}

		if (current !== root && PROTECTED_TAGS.has(current.tagName)) continue;

		const rootKind = definitionRootKind(current);
		if (rootKind !== undefined) {
			roots.push({ element: current, kind: rootKind, order: roots.length + 1 });
		}
		const kind = definitionKind(current);
		if (kind !== undefined) {
			const rawId = rawDefinitionId(current);
			const hidden = kind === 'hidden' || isHiddenByAttributes(current) || insideHiddenAncestor(current);
			definitions.push({
				element: current,
				kind,
				rawId,
				definitionKey: rawId === '' ? '' : normalizeFootnoteKey(rawId),
				label: definitionLabel(current),
				order: definitions.length + 1,
				hidden,
				backlinks: collectBacklinks(current),
			});
		}

		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) stack.push(child);
		}
	}

	return { ok: true, value: { definitions, roots } };
}
