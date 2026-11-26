/**
 * RFC-6101 Story A — the generic validated-Profile builder.
 *
 * `buildValidatedContentProfile` is the single source of truth for turning
 * normalized content HTML into a validated Profile: parse a private tree,
 * lift DOM-facing evidence markers (footnote definitions, callout titles),
 * canonicalize through the restricted standard-DOM adapter and validate at
 * the RFC-5101 exporter boundary. The hard-fork `read` path is the sole
 * consumer, so the Profile boundary stays a single truth with no duplicated
 * canonicalization.
 *
 * Module constraints: DOM-facing only through the caller-supplied standard
 * `Document` (any implementation) and the private tree parsed from it; the
 * caller's document is never mutated. Depends on `stages/normalize`
 * (adapter + canonicalizer) and `profile/validation/validated-profile` — never the
 * reverse, never an exporter.
 */

import type { ProfileValidationIssue } from '../../profile/validation/validator';
import { parseHTML } from '../../utils/dom';
import {
	createStandardDomAdapter,
	standardDomAdapterUnknownHandler,
	type HostNodeLike
} from './standard-dom-adapter';
import { canonicalizeProfile, createNodeIdSequence, type NodeIdSequence } from './profile-canonicalizer';
import type { FootnoteDefinition } from '../../profile/references';
import { createFootnoteId } from '../../profile/references';
import type { MetadataClaim } from '../../profile/document';
import {
	validateProfile,
	type ValidatedDocumentProfile
} from '../../profile/validation/validated-profile';

/**
 * Structural aliases over the standard lib.dom surface: this module never
 * imports concrete DOM implementations and stays portable across
 * linkedom/JSDOM/happy-dom and the browser.
 */
type BridgeDocument = Document;
type BridgeElement = Element;
type BridgeQueryRoot = Element | DocumentFragment;

function asBridgeElement(node: unknown): Element | undefined {
	if (typeof node !== 'object' || node === null) return undefined;
	if ((node as HostNodeLike).nodeType !== 1) return undefined;
	return node as Element;
}

function toStaticList<T>(collection: ArrayLike<T>): T[] {
	const items: T[] = [];
	for (let index = 0; index < collection.length; index += 1) {
		const item = collection[index];
		if (item !== undefined) items.push(item);
	}
	return items;
}

function isElementNode(node: Node | null): node is BridgeElement {
	return node !== null && node.nodeType === 1;
}

function owningTable(element: BridgeElement): BridgeElement | undefined {
	for (let current: BridgeElement | null = element.parentElement; current !== null; current = current.parentElement) {
		if (current.tagName.toLowerCase() === 'table') return current;
	}
	return undefined;
}

/**
 * Legacy Turndown flattens layout tables (single-column or table-containing)
 * into their direct cell contents. Profile tables only accept inline cells,
 * so this has to happen before canonicalization while nested data tables stay
 * inside the moved cell content. Traversal is strictly local (childNodes /
 * parentElement) — no root-wide selector scans.
 */
function flattenLayoutTables(root: BridgeQueryRoot): void {
	const findTablesLocally = (): BridgeElement[] => {
		const tables: BridgeElement[] = [];
		const walk = (node: Node): void => {
			for (const child of toStaticList(node.childNodes)) {
				const element = asBridgeElement(child);
				if (element === undefined) continue;
				if (element.tagName.toLowerCase() === 'table') tables.push(element);
				walk(child);
			}
		};
		walk(root);
		return tables;
	};
	const collectLayoutTableParts = (
		table: BridgeElement
	): { nested: boolean; rows: BridgeElement[]; cells: BridgeElement[] } => {
		const parts = { nested: false, rows: [] as BridgeElement[], cells: [] as BridgeElement[] };
		const walk = (node: Node): void => {
			for (const child of toStaticList(node.childNodes)) {
				const element = asBridgeElement(child);
				if (element === undefined) continue;
				const tag = element.tagName.toLowerCase();
				if (tag === 'table') {
					parts.nested = true;
					continue;
				}
				const parent = element.parentElement;
				if (tag === 'tr' && parent !== null && owningTable(element) === table) {
					parts.rows.push(element);
				} else if (
					(tag === 'td' || tag === 'th') &&
						parent !== null &&
						parent.tagName.toLowerCase() === 'tr' &&
						owningTable(element) === table
				) {
					parts.cells.push(element);
				}
				walk(child);
			}
		};
		walk(table);
		return parts;
	};
	for (const table of findTablesLocally()) {
		const parentTable = owningTable(table) ?? null;
		if (parentTable !== null) continue;
		const { nested, rows, cells } = collectLayoutTableParts(table);
		const counts = rows.map(row => cells.filter(cell => cell.parentElement === row).length);
		const singleColumn = rows.length > 0 && new Set(counts).size === 1 && (counts[0] ?? 0) <= 1;
		if (!nested && !singleColumn) continue;
		const owner = table.ownerDocument;
		if (owner === null || cells.length === 0) continue;
		const replacement = owner.createDocumentFragment();
		for (const cell of cells) {
			while (cell.firstChild !== null) replacement.appendChild(cell.firstChild);
		}
		table.replaceWith(replacement);
	}
}

/** Preserve inline emphasis that legacy Turndown leaves inside code spans. */
function normalizeInlineCodeMarkup(root: BridgeQueryRoot): void {
	const markers = new Map([
		['em', '*'], ['i', '*'], ['strong', '**'], ['b', '**'],
		['del', '~~'], ['s', '~~'], ['strike', '~~']
	]);
	const serialize = (node: Node): string => {
		if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue ?? '';
		if (!isElementNode(node)) return '';
		const marker = markers.get(node.tagName.toLowerCase());
		const value = toStaticList(node.childNodes).map(serialize).join('');
		return marker === undefined ? value : `${marker}${value}${marker}`;
	};
	const hasPreAncestor = (node: Node): boolean => {
		for (let ancestor = node.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
			if (ancestor.tagName.toLowerCase() === 'pre') return true;
		}
		return false;
	};
	const hasStyledDescendant = (node: Node): boolean => {
		for (const child of toStaticList(node.childNodes)) {
			if (isElementNode(child)) {
				if (markers.has(child.tagName.toLowerCase())) return true;
				if (hasStyledDescendant(child)) return true;
			}
		}
		return false;
	};
	const collectCodeElements = (node: Node, codes: Node[]): void => {
		for (const child of toStaticList(node.childNodes)) {
			if (!isElementNode(child)) continue;
			if (child.tagName.toLowerCase() === 'pre') continue;
			if (child.tagName.toLowerCase() === 'code') codes.push(child);
			collectCodeElements(child, codes);
		}
	};
	const codes: Node[] = [];
	collectCodeElements(root, codes);
	for (const code of codes) {
		if (hasPreAncestor(code)) continue;
		if (!hasStyledDescendant(code) || code.ownerDocument === null) continue;
		const value = toStaticList(code.childNodes).map(serialize).join('');
		while (code.firstChild !== null) code.removeChild(code.firstChild);
		code.appendChild(code.ownerDocument.createTextNode(value));
	}
}

/** Collect `.comment-content` elements with a `.gmail` ancestor, in document order, without a root-wide selector scan. */
function collectGmailCommentContents(root: BridgeQueryRoot): Element[] {
	const found: Element[] = [];
	const walk = (node: Element, insideGmail: boolean): void => {
		const gmailHere = insideGmail || node.classList.contains('gmail');
		for (const child of toStaticList(node.children)) {
			if (
				gmailHere && child.classList.contains('comment-content')
			) {
				found.push(child);
			}
			walk(child, gmailHere);
		}
	};
	for (const child of toStaticList(root.children)) walk(child, false);
	return found;
}

/** Preserve Gmail's div-delimited comment lines as real paragraphs. */
function normalizeGmailCommentContent(root: BridgeQueryRoot): void {
	for (const content of collectGmailCommentContents(root)) {
		const directDivs = toStaticList(content.children).filter(child => child.tagName.toLowerCase() === 'div');
		if (directDivs.length === 0) continue;
		const blocks: Node[][] = [];
		const addBlock = (nodes: Node[]): void => {
			if (nodes.some(node => !isElementNode(node) ? (node.textContent ?? '').trim() !== '' : true)) {
				blocks.push(nodes);
			}
		};
		const walk = (nodes: Node[]): void => {
			let inline: Node[] = [];
			const flush = (): void => {
				if (inline.length > 0) addBlock(inline);
				inline = [];
			};
			for (const node of nodes) {
				if (isElementNode(node) && node.tagName.toLowerCase() === 'div') {
					const children = toStaticList(node.childNodes);
					const hasNestedDiv = children.some(child => isElementNode(child) && child.tagName.toLowerCase() === 'div');
					if (hasNestedDiv) {
						for (const child of children) {
							if (isElementNode(child) && child.tagName.toLowerCase() === 'div') {
								flush();
								walk([child]);
							} else {
								inline.push(child);
							}
						}
						flush();
					} else {
						flush();
						addBlock(children);
					}
				} else {
					inline.push(node);
				}
			}
			flush();
		};
		walk(toStaticList(content.childNodes));
		if (blocks.length === 0) continue;
		while (content.firstChild !== null) content.removeChild(content.firstChild);
		for (const nodes of blocks) {
			const paragraph = content.ownerDocument.createElement('p');
			for (const node of nodes) paragraph.appendChild(node);
			content.appendChild(paragraph);
		}
	}
}

/**
 * RFC-6201 Story D batch 4: the closed-set inline kinds
 * `subscript`/`superscript` (standard DOM adapter -> Profile canonicalizer)
 * carry the semantics. Canonical `read` plus `exportDocument` therefore
 * round-trips these elements, while each exporter owns any explicit loss
 * policy and diagnostics for formats that cannot represent them.
 */

/** Metadata claims lifted from the canonical extraction session's metadata fields. */
export interface ProfileMetadataInput {
	title?: string;
	description?: string;
	author?: string;
	published?: string;
	site?: string;
	language?: string;
	image?: string;
}

function claim(key: MetadataClaim['key'], value: string | undefined): MetadataClaim | undefined {
	if (value === undefined || value === '') return undefined;
	return { key, value, source: 'source', confidence: 1 };
}

/** Build deterministic metadata claims from canonical extraction metadata fields. */
function metadataClaims(metadata: ProfileMetadataInput | undefined): MetadataClaim[] {
	if (metadata === undefined) return [];
	const claims: MetadataClaim[] = [];
	for (const entry of [
		claim('title', metadata.title),
		claim('description', metadata.description),
		claim('author', metadata.author),
		claim('published', metadata.published),
		claim('site', metadata.site),
		claim('language', metadata.language),
		claim('image', metadata.image)
	]) {
		if (entry !== undefined) claims.push(entry);
	}
	return claims;
}

/** Result of lifting footnote evidence out of the private tree. */
interface FootnoteEvidence {
	readonly definitions: readonly FootnoteDefinition[];
	/** host marker key (fnref primary id) → definition id */
	readonly refMap: ReadonlyMap<string, string>;
}

/**
 * Extract footnote definitions from the legacy `#footnotes` section and
 * canonicalize their content into Profile nodes. Mutates only the private
 * tree: removes the leading marker `sup`, backlink anchors and the whole
 * `#footnotes` ordered list (its content lives on the profile's `footnotes`
 * collection now).
 */
/**
 * Collect matching descendant elements of `node` (excluding `node` itself)
 * in document order using a strictly local `childNodes` walk — the local
 * equivalent of a descendant selector scan without selector engine support.
 */
function collectDescendantsLocal(
	node: Node,
	accept: (element: Element) => boolean
): Element[] {
	const found: Element[] = [];
	const visit = (current: Node): void => {
		for (const child of toStaticList(current.childNodes)) {
			const element = asBridgeElement(child as HostNodeLike);
			if (element === undefined) continue;
			if (accept(element)) found.push(element);
			visit(child);
		}
	};
	visit(node);
	return found;
}

function liftFootnotes(
	root: BridgeQueryRoot,
	claims: readonly MetadataClaim[],
	nodeIdSequence: NodeIdSequence,
	report: (code: string) => void
): FootnoteEvidence {
	const definitions: FootnoteDefinition[] = [];
	const refMap = new Map<string, string>();
	const pending: { item: Element; id: FootnoteDefinition['id']; label?: string }[] = [];
	// The legacy definition list: `ol` whose parent carries id "footnotes".
	const lists = collectDescendantsLocal(root, (element) => element.nodeName.toLowerCase() === 'ol').filter(
		(list) => {
			const parent = list.parentNode;
			const parentElement = typeof parent === 'object' && parent !== null
				? asBridgeElement(parent as HostNodeLike)
				: undefined;
			return parentElement !== undefined && parentElement.getAttribute('id') === 'footnotes';
		});
	for (const list of lists) {
		// Only direct list children are definitions. Descendant `<li>` nodes
		// belong to nested lists inside a definition and must remain content,
		// otherwise each bullet is incorrectly minted as a new footnote.
		const items: Element[] = [];
		for (const child of toStaticList(list.childNodes)) {
			const element = asBridgeElement(child as HostNodeLike);
			if (element !== undefined && element.nodeName.toLowerCase() === 'li') items.push(element);
		}
		for (const item of items) {
			const itemIndex = pending.length + 1;
			const minted = createFootnoteId(`fn${itemIndex}`);
			if (!minted.ok) continue;
			const liId = item.getAttribute('id');
			let label: string | undefined;
			if (liId !== null && liId.startsWith('fn:')) {
				label = liId.replace('fn:', '');
			} else if (liId !== null) {
				const match = liId.split('/').pop()?.match(/cite_note-(.+)/);
				label = match?.[1] ?? liId;
			}
			label = label?.toLowerCase();
			pending.push({ item, id: minted.id, ...(label === undefined ? {} : { label }) });
			// Explicit labels take priority over positional compatibility aliases.
			if (label !== undefined && !refMap.has(label)) refMap.set(label, minted.id);
		}
	}
	for (const [index, entry] of pending.entries()) {
		const position = String(index + 1);
		if (!refMap.has(position)) refMap.set(position, entry.id);
	}
	for (const { item, id, label } of pending) {
		const sups = collectDescendantsLocal(item, element => element.nodeName.toLowerCase() === 'sup');
		const anchors = collectDescendantsLocal(item, element => element.nodeName.toLowerCase() === 'a');
		for (const sup of sups) {
			if (!sup.getAttribute('id')?.startsWith('fnref:') && (sup.textContent ?? '').trim() === label) sup.remove();
		}
		for (const anchor of anchors) {
			if (anchor.getAttribute('href')?.includes('#fnref')) anchor.remove();
		}
		const canonicalized = canonicalizeProfile(item, createStandardDomAdapter({ footnoteRefMap: refMap, onDegradation: report }), {
			onUnknownNode: standardDomAdapterUnknownHandler,
			metadata: { claims },
			nodeIdSequence
		});
		for (const issue of canonicalized.issues) report(issue.code);
		for (const code of canonicalized.exceededLimits) report(code);
		definitions.push({ id, ...(label === undefined ? {} : { label }), content: canonicalized.root.children });
	}
	for (const list of lists) list.remove();
	return { definitions, refMap };
}

/**
 * Pre-clean the private tree exactly where the legacy renderer applied DOM
 * removals before rendering: `wbr`, `style`/`script`, footnote backlink
 * anchors and task-list checkboxes (after extracting their semantic state). Traversal is strictly local (childNodes / parentElement /
 * classList / attributes) — no root-wide selector scans and no `closest`;
 * the query root itself stays excluded, matching `querySelectorAll` on the
 * root, and everything is collected in document order before removal.
 */
/** First `.callout-title` descendant in document order, found by local child traversal. */
function findCalloutTitleLocal(callout: Element): Element | undefined {
	let found: Element | undefined;
	const scan = (node: Element): void => {
		for (const child of toStaticList(node.children)) {
			if (found === undefined && child.classList.contains('callout-title')) {
				found = child;
				continue;
			}
			scan(child);
		}
	};
	scan(callout);
	return found;
}

/** First `.callout-title-inner` descendant in document order, found by local child traversal. */
function findCalloutTitleInnerLocal(title: Element): Element | undefined {
	let found: Element | undefined;
	const scan = (node: Element): void => {
		for (const child of toStaticList(node.children)) {
			if (found === undefined && child.classList.contains('callout-title-inner')) {
				found = child;
				continue;
			}
			scan(child);
		}
	};
	scan(title);
	return found;
}

/** Only a leading checkbox owned by this list item carries task semantics. */
function taskState(item: Element): boolean | undefined {
	let first: Element | undefined;
	let blocked = false;
	const walk = (node: Node): void => {
		for (const child of toStaticList(node.childNodes)) {
			if (first !== undefined || blocked) return;
			if (child.nodeType === 3 && child.textContent?.trim()) { blocked = true; return; }
			const element = asBridgeElement(child);
			if (element === undefined) continue;
			const tag = element.tagName.toLowerCase();
			if (tag === 'ul' || tag === 'ol' || tag === 'form') { blocked = true; return; }
			if (tag === 'input') {
				if (element.getAttribute('type')?.toLowerCase() === 'checkbox') first = element;
				else blocked = true;
				return;
			}
			walk(element);
		}
	};
	walk(item);
	return first === undefined ? undefined : first.hasAttribute('checked');
}

function preClean(root: BridgeQueryRoot): void {
	const removals: Element[] = [];
	const calloutTitles: { callout: Element; title: Element }[] = [];
	const walk = (node: Node): void => {
		for (const child of toStaticList(node.childNodes)) {
			const element = asBridgeElement(child);
			if (element === undefined) continue;
			const tag = element.tagName.toLowerCase();
			element.removeAttribute('data-h2w-checked');
			if (tag === 'li') {
				const checked = taskState(element);
				if (checked !== undefined) element.setAttribute('data-h2w-checked', String(checked));
			}
			if (tag === 'wbr' || tag === 'style' || tag === 'script') {
				removals.push(element);
				continue;
			}
			if (tag === 'a') {
				const href = element.getAttribute('href');
				if (href !== null && href.includes('#fnref')) {
					removals.push(element);
					continue;
				}
			}
			if (tag === 'input') {
				const type = element.getAttribute('type');
				if (type !== null && type.toLowerCase() === 'checkbox') {
					removals.push(element);
					continue;
				}
			}
			if (element.hasAttribute('data-callout')) {
				const title = findCalloutTitleLocal(element);
				if (title !== undefined) calloutTitles.push({ callout: element, title });
			}
			walk(element);
		}
	};
	walk(root);
	for (const element of removals) element.remove();
	// Callouts: the title subtree is presentation chrome (icon SVGs, fold
	// chevron) in the Profile path; its text is lifted into the safe
	// `data-callout-title` evidence marker first (RFC-5102 Story C: the
	// title is no longer unconditionally discarded) and the element is
	// then removed so only `.callout-content` (or the remainder) carries
	// content.
	for (const { callout, title } of calloutTitles) {
		if (callout.getAttribute('data-callout-title') === null) {
			const inner = findCalloutTitleInnerLocal(title);
			if (inner !== undefined) {
				const text = (inner.textContent ?? '').trim();
				if (text !== '') callout.setAttribute('data-callout-title', text);
			}
		}
		title.remove();
	}
	flattenLayoutTables(root);
	normalizeGmailCommentContent(root);
	normalizeInlineCodeMarkup(root);
}

/**
 * RFC-5301 Story A: the canonicalize → validate half of the bridge, kept
 * behavior-identical to the markdown path and exposed so the public `read`
 * API can mint the same frozen validated profile without invoking an
 * exporter.
 */
export type ContentProfileBuildResult =
	| {
			readonly status: 'success';
			readonly profile: ValidatedDocumentProfile;
			readonly diagnostics: readonly { readonly code: string; readonly path: string; readonly message: string }[];
		}
	| { readonly status: 'failure'; readonly issues: readonly ProfileValidationIssue[] };

export function buildValidatedContentProfile(
	doc: BridgeDocument,
	contentHtml: string,
	metadata?: ProfileMetadataInput
): ContentProfileBuildResult {
	if (contentHtml === '') {
		return { status: 'failure', issues: [{ code: 'not-an-object' as const, path: '$', message: 'no content extracted' }] };
	}
	const claims = metadataClaims(metadata);
	// Deduplicate known losses and cap the channel independently of input size.
	// Keep messages source-free: canonicalizer issue text can quote raw input.
	const codes = new Set<string>();
	const report = (code: string): void => {
		if (codes.size < 64) codes.add(code);
	};
	const fragment = parseHTML(doc, contentHtml) as DocumentFragment;
	preClean(fragment);
	/**
	 * RFC-5102 Story C: one shared node-id sequence spans the footnote
	 * subtree runs and the main content run, so every node minted for this
	 * Profile (definition contents and main tree) is globally unique — the
	 * exporter validator fails closed on duplicate node ids.
	 */
	const nodeIdSequence = createNodeIdSequence();
	const evidence = liftFootnotes(fragment, claims, nodeIdSequence, report);

	const result = canonicalizeProfile(fragment, createStandardDomAdapter({
		footnoteRefMap: evidence.refMap,
		onDegradation: report,
	}), {
		onUnknownNode: standardDomAdapterUnknownHandler,
		metadata: { claims },
		nodeIdSequence,
		...(evidence.definitions.length > 0 ? { footnotes: evidence.definitions } : {})
	});
	for (const issue of result.issues) report(issue.code);
	for (const code of result.exceededLimits) report(code);
	if (result.root.children.length === 0) report('empty-semantic-content');
	const validated = validateProfile(result.profile);
	if (validated.status !== 'success') {
		return { status: 'failure', issues: validated.issues };
	}
	const messages: Readonly<Record<string, string>> = {
		'math-source-fallback': 'MathML conversion failed; the source was preserved as literal code.',
		'footnote-definition-missing': 'A footnote definition was unavailable; its marker was preserved as superscript.',
		'list-start-unsupported': 'An ordered-list start was outside the supported integer range; default numbering was used.',
		'empty-semantic-content': 'Extraction produced no representable semantic content.',
	};
	return { status: 'success', profile: validated.profile,
		diagnostics: Object.freeze(Array.from(codes, code => Object.freeze({
			code, path: '/profile/content', message: messages[code] ??
				(code.startsWith('resource-') ? 'Content conversion reached a resource limit; some content may be omitted.' :
					'Content conversion used a fallback or omitted an unrepresentable structure.'),
		}))),
	};
}
