/**
 * RFC-5102 Story C production wiring — normalized HTML → validated Profile
 * → built-in registry markdown exporter.
 *
 * This is the DOM-facing bridge that finally routes the public
 * `markdown` / `separateMarkdown` response paths through the Profile
 * boundary: parse the normalized HTML into a private tree, lift the
 * DOM-facing evidence markers (footnote definitions, callout structure),
 * canonicalize through the restricted standard-DOM adapter, validate at the
 * RFC-5101 exporter boundary and export via `BUILT_IN_EXPORTER_REGISTRY`
 * (`markdown`, legacy flavor). The legacy Turndown renderer is no longer on
 * the production markdown path.
 *
 * Module constraints:
 * - DOM-facing: may read the injected `Document` (any standard
 *   implementation) and mutate only the private tree it parsed itself; the
 *   caller's document is never touched.
 * - May depend on `stages/normalize` (adapter + canonicalizer),
 *   `profile/validation/exporter` and `exporters/registry` — never the
 *   reverse. The exporter itself stays DOM-free; all DOM reading lives in
 *   this bridge and the adapter.
 * - Error policy mirrors the legacy path: markdown conversion never throws
 *   and never blocks the response; on a validation/export failure the
 *   markdown field falls back to the empty string (observable, testable,
 *   never a partial or fabricated document).
 */

import { escapeHtml, parseHTML } from '../../utils/dom';
import {
	createStandardDomAdapter,
	standardDomAdapterUnknownHandler,
	type HostNodeLike
} from './standard-dom-adapter';
import { canonicalizeProfile, createNodeIdSequence, type NodeIdSequence } from './profile-canonicalizer';
import type { FootnoteDefinition } from '../../profile/references';
import { createFootnoteId } from '../../profile/references';
import type { MetadataClaim } from '../../profile/document';
import { validateExporterProfile } from '../../profile/validation/exporter';
import type { ExporterValidationIssue, ValidatedDocumentProfile } from '../../profile/validation/exporter';
import {
	BUILT_IN_EXPORTER_REGISTRY,
	runRegisteredExporter
} from '../../exporters/registry';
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

/** Legacy blank quoted-line run (see `src/markdown.ts`). */
const BLANK_QUOTE_LINE_RUN = /^([ \t]*>[ \t>]*)(?:\n[ \t]*>[ \t>]*)+$/gm;

/** Placeholder prefix for safe inline image data kept across Profile URL policy. */
const DATA_IMAGE_TOKEN_PREFIX = '%%DEFDATA-IMAGE-';
const LAYOUT_BREAK_TOKEN_PREFIX = '%%DEFLAYOUT-BREAK-';

function isElementNode(node: Node | null): node is BridgeElement {
	return node !== null && node.nodeType === 1;
}

function owningTable(element: BridgeElement): BridgeElement | undefined {
	for (let current: BridgeElement | null = element.parentElement; current !== null; current = current.parentElement) {
		if (current.tagName.toLowerCase() === 'table') return current;
	}
	return undefined;
}

/** A direct row/cell of a table, excluding descendants of nested tables. */
function isDirectTableElement(element: BridgeElement, table: BridgeElement): boolean {
	if (owningTable(element) !== table) return false;
	if (element.tagName.toLowerCase() === 'tr') return true;
	return element.tagName.toLowerCase() === 'td' || element.tagName.toLowerCase() === 'th';
}

/**
 * Legacy Turndown flattens layout tables (single-column or table-containing)
 * into their direct cell contents. Profile tables only accept inline cells,
 * so this has to happen before canonicalization while nested data tables stay
 * inside the moved cell content.
 */
function flattenLayoutTables(root: BridgeQueryRoot): void {
	for (const table of toStaticList(root.querySelectorAll('table'))) {
		const parentTable = table.parentElement?.closest('table') ?? null;
		if (parentTable !== null) continue;
		const nested = table.querySelector('table') !== null;
		const rows = toStaticList(table.querySelectorAll('tr')).filter(row => isDirectTableElement(row, table));
		const cells = toStaticList(table.querySelectorAll('td, th')).filter(cell =>
			isDirectTableElement(cell, table) && cell.parentElement?.tagName.toLowerCase() === 'tr'
		);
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

/** Keep Turndown's two-space hard break after a nested layout-table section. */
function protectLayoutTableBreaks(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const br of toStaticList(root.querySelectorAll('br'))) {
		let previous: Node | null = br.previousSibling;
		while (previous !== null && previous.nodeType === 3 && (previous.nodeValue ?? '').trim() === '') {
			previous = previous.previousSibling;
		}
		let next: Node | null = br.nextSibling;
		while (next !== null && next.nodeType === 3 && (next.nodeValue ?? '').trim() === '') {
			next = next.nextSibling;
		}
		const previousElement = isElementNode(previous) ? previous : undefined;
		const nextElement = isElementNode(next) ? next : undefined;
		if (previousElement?.tagName.toLowerCase() !== 'table') continue;
		if (nextElement === undefined || !['b', 'strong'].includes(nextElement.tagName.toLowerCase())) continue;
		const token = `${LAYOUT_BREAK_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token) || br.ownerDocument === null) continue;
		br.replaceWith(br.ownerDocument.createTextNode(token));
		restorations.set(token, '  \n');
	}
	return restorations;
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
	for (const code of toStaticList(root.querySelectorAll('code'))) {
		if (code.closest('pre') !== null) continue;
		const hasStyledDescendant = toStaticList(code.querySelectorAll('em, i, strong, b, del, s, strike')).length > 0;
		if (!hasStyledDescendant || code.ownerDocument === null) continue;
		const value = toStaticList(code.childNodes).map(serialize).join('');
		while (code.firstChild !== null) code.removeChild(code.firstChild);
		code.appendChild(code.ownerDocument.createTextNode(value));
	}
}

/** Preserve Gmail's div-delimited comment lines as real paragraphs. */
function normalizeGmailCommentContent(root: BridgeQueryRoot): void {
	for (const content of toStaticList(root.querySelectorAll('.gmail .comment-content'))) {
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

/** Protect data-image URLs rejected by the Profile URL policy. */
function protectDataImages(root: BridgeQueryRoot, contentHtml: string): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const image of toStaticList(root.querySelectorAll('img'))) {
		const src = image.getAttribute('src') ?? '';
		if (!/^data:image\/[a-z0-9.+-]+;/i.test(src)) continue;
		const token = `${DATA_IMAGE_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token) || image.ownerDocument === null) continue;
		const alt = image.getAttribute('alt') ?? '';
		const title = image.getAttribute('title');
		const titleSuffix = title === null ? '' : ` "${title.replace(/"/g, '\\\"')}"`;
		image.replaceWith(image.ownerDocument.createTextNode(token));
		restorations.set(token, `![${alt}](${src}${titleSuffix})`);
	}
	return restorations;
}

/**
 * Minimal production fix (fixture `footnotes--maggieappleton.com-xanadu-patterns`):
 * the legacy Markdown renderer passed pure-text `<sub>` elements through as
 * raw HTML, while the Profile canonicalizer has no `sub` representation and
 * drops the element keeping only its text. To keep the legacy output without
 * extending the ProfileNode union, the bridge swaps each safe pure-text
 * `<sub>` for a unique ASCII placeholder token that survives markdown
 * escaping unchanged, then restores the reconstructed `<sub>...</sub>` at
 * the very end of legacy post-processing. Tokens are guarded against user
 * text collisions: a token already present in the source HTML voids that
 * substitution (the element then degrades to plain text, as today). Only
 * pure-text content is restored — attributes and child markup never flow
 * back into the output.
 */
const SUB_TOKEN_PREFIX = '%%DEFSUB-TOKEN-';

function escapeSubText(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function protectTextSubElements(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const sub of toStaticList(root.querySelectorAll('sub'))) {
		const text = sub.textContent ?? '';
		if (text === '' || sub.querySelector('*') !== null) continue;
		const token = `${SUB_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token)) continue;
		const owner = sub.ownerDocument;
		if (owner === null) continue;
		sub.replaceWith(owner.createTextNode(token));
		restorations.set(token, `<sub>${escapeSubText(text)}</sub>`);
	}
	return restorations;
}

/**
 * Minimal production fix (RFC-5102 Story C legacy parity, fixture
 * `issues--144-arxiv-footnote-marks`): the legacy Markdown renderer kept
 * non-footnote `<sup>` elements (e.g. `<sup class="note">2</sup>`) as raw
 * HTML, while the Profile canonicalizer has no `sup` representation beyond
 * footnote references and drops the element keeping only its text. The same
 * placeholder-token technique as `protectTextSubElements` bridges the gap:
 * - only pure-text `sup` elements are protected (no child elements),
 * - footnote markers (`id="fnref:…"`) are left untouched so `liftFootnotes`
 *   and the adapter's `footnote-ref` semantics still claim them,
 * - only the text is restored — attributes and child markup never flow
 *   back into the output (no raw DOM reaches the exporter).
 */
const SUP_TOKEN_PREFIX = '%%DEFSUP-TOKEN-';

/**
 * X Article's extracted author metadata is an empty block to the legacy
 * renderer: its `<meta>` children produce a single space-only line between
 * the title block and the first paragraph. Preserve that narrow legacy
 * artifact through the Profile boundary without carrying DOM or attributes
 * into the exporter.
 */
const X_ARTICLE_EMPTY_BLOCK_TOKEN_PREFIX = '%%DEFX-EMPTY-BLOCK-';

function protectXArticleEmptyBlocks(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const article of toStaticList(root.querySelectorAll('article.x-article'))) {
		for (const child of toStaticList(article.children)) {
			if (child.tagName.toLowerCase() !== 'div') continue;
			if ((child.textContent ?? '').trim() !== '' || child.querySelector('meta') === null) continue;
			const token = `${X_ARTICLE_EMPTY_BLOCK_TOKEN_PREFIX}${index}-TOKEN%%`;
			index += 1;
			if (contentHtml.includes(token)) continue;
			const owner = child.ownerDocument;
			if (owner === null) continue;
			child.replaceWith(owner.createTextNode(token));
			restorations.set(token, ' ');
		}
	}
	return restorations;
}

function protectTextSupElements(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const sup of toStaticList(root.querySelectorAll('sup'))) {
		const id = sup.getAttribute('id');
		if (id !== null && id.startsWith('fnref:')) continue;
		const text = sup.textContent ?? '';
		if (text === '' || sup.querySelector('*') !== null) continue;
		const token = `${SUP_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token)) continue;
		const owner = sup.ownerDocument;
		if (owner === null) continue;
		sup.replaceWith(owner.createTextNode(token));
		restorations.set(token, `<sup>${escapeSubText(text)}</sup>`);
	}
	return restorations;
}

/**
 * Minimal production fix (RFC-5102 Story C legacy parity, Vimeo embeds):
 * the standard DOM adapter canonicalizes only YouTube/Twitter/X embed
 * iframes to images, so a Vimeo player iframe reaches the unknown-node
 * handler and is dropped without any text. To keep the legacy output
 * without extending the ProfileNode union, the bridge swaps each safe
 * Vimeo player iframe (https `player.vimeo.com/video/…` src, no child
 * markup) for a unique ASCII placeholder token and restores a hand-built
 * `<iframe>` at the very end of legacy post-processing. Only the fixed
 * attribute whitelist (src, width, height, frameborder, allow,
 * allowfullscreen) flows back into the output, attribute-escaped from the
 * sanitized DOM; `style`, `srcdoc`, event handlers and any other
 * attribute never do. Tokens are guarded against user text collisions:
 * a token already present in the source HTML voids that substitution
 * (the element then degrades to being dropped, as today).
 */
const VIMEO_IFRAME_TOKEN_PREFIX = '%%DEFVIMEO-IFRAME-';

/** Preserve the leading space Turndown keeps for loose MathJax runs. */
const LOOSE_MATHJAX_SPACE_TOKEN_PREFIX = '%%DEFMATHJAX-SPACE-';

function protectLooseMathJaxLeadingSpaces(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const container of toStaticList(root.querySelectorAll(
		'mjx-container, [data-defuddle-math-display="inline"][data-defuddle-math-engine="mathjax-v3"]'
	))) {
		if (container.getAttribute('display') === 'true') continue;
		const ownerElement = container.parentElement;
		if (ownerElement !== null && ['p', 'li', 'blockquote'].includes(ownerElement.tagName.toLowerCase())) continue;
		let previous: Node | null = container.previousSibling;
		while (previous !== null && previous.nodeType === 3 && (previous.nodeValue ?? '').trim() === '') {
			previous = previous.previousSibling;
		}
		if (previous !== null && previous.nodeType === 3) continue;
		const token = `${LOOSE_MATHJAX_SPACE_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token)) continue;
		const owner = container.ownerDocument;
		if (owner === null) continue;
		const parent = container.parentNode;
		if (parent === null) continue;
		parent.insertBefore(owner.createTextNode(token), container);
		restorations.set(token, ' ');
	}
	return restorations;
}

const VIMEO_IFRAME_ALLOWED_ATTRIBUTES = [
	'src',
	'width',
	'height',
	'frameborder',
	'allow',
	'allowfullscreen'
] as const;

function isVimeoPlayerIframeSrc(src: string): boolean {
	let url: URL;
	try {
		url = new URL(src);
	} catch {
		return false;
	}
	return (
		url.protocol === 'https:' &&
		url.hostname === 'player.vimeo.com' &&
		url.pathname.startsWith('/video/')
	);
}

function buildVimeoIframeHtml(iframe: BridgeElement): string {
	const parts: string[] = [];
	for (const name of VIMEO_IFRAME_ALLOWED_ATTRIBUTES) {
		if (!iframe.hasAttribute(name)) continue;
		parts.push(`${name}="${escapeHtml(iframe.getAttribute(name) ?? '')}"`);
	}
	const attributes = parts.length === 0 ? '' : ` ${parts.join(' ')}`;
	return `<iframe${attributes}></iframe>`;
}

function protectVimeoIframes(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const iframe of toStaticList(root.querySelectorAll('iframe'))) {
		const src = iframe.getAttribute('src');
		if (src === null || src === '') continue;
		if (!isVimeoPlayerIframeSrc(src)) continue;
		if (iframe.querySelector('*') !== null) continue;
		const token = `${VIMEO_IFRAME_TOKEN_PREFIX}${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token)) continue;
		const owner = iframe.ownerDocument;
		if (owner === null) continue;
		iframe.replaceWith(owner.createTextNode(token));
		restorations.set(token, buildVimeoIframeHtml(iframe));
	}
	return restorations;
}

/** Preserve legacy fenced-code rendering for preformatted content in tables. */
function protectTableCellCodeBlocks(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const cell of toStaticList(root.querySelectorAll('td, th'))) {
		for (const pre of toStaticList(cell.querySelectorAll('pre'))) {
			if (pre.closest('td, th') !== cell) continue;
			const code = pre.querySelector('code');
			const value = (code?.textContent ?? pre.textContent ?? '')
				.replace(/[ \t\n\r\f]+/g, ' ')
				.trim();
			if (value === '') continue;
			const token = `%%DEFTABLE-CODE-${index}-TOKEN%%`;
			index += 1;
			if (contentHtml.includes(token)) continue;
			const owner = pre.ownerDocument;
			if (owner === null) continue;
			pre.replaceWith(owner.createTextNode(token));
			restorations.set(token, '``` ' + value + ' ```');
		}
	}
	return restorations;
}

/**
 * MathJax owns its SVG preview and the math evidence reader has a separate
 * recovery path for it. Restoring that preview as raw HTML would bypass the
 * recovered MathML/TeX representation, so only ordinary SVG elements are
 * bridged here.
 */
function isMathJaxSvg(element: BridgeElement): boolean {
	for (let current: Element | null = element; current !== null; current = current.parentElement) {
		const tagName = current.tagName.toLowerCase();
		if (tagName === 'math' || tagName === 'mjx-container') return true;
		if (current.getAttribute('jax')?.toLowerCase() === 'svg') return true;
		const className = current.getAttribute('class') ?? '';
		if (className.split(/\s+/).some(token => token === 'MathJax' || token === 'MathJax_SVG')) {
			return true;
		}
	}
	return false;
}

/** Tiny anonymous SVG separators/icons are presentation chrome, not content. */
function isDecorativeTinySvg(element: BridgeElement): boolean {
	if (
		element.hasAttribute('id') ||
		element.hasAttribute('class') ||
		element.hasAttribute('viewBox')
	) {
		return false;
	}
	const width = Number.parseFloat(element.getAttribute('width') ?? '');
	const height = Number.parseFloat(element.getAttribute('height') ?? '');
	return (Number.isFinite(width) && width > 0 && width < 33) ||
		(Number.isFinite(height) && height > 0 && height < 33);
}

function escapeSvgText(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface SvgSerializationContext {
	readonly chunks: string[];
	lastTextChunkIndex: number | undefined;
	lastTextValue: string | undefined;
}

function appendSvgText(context: SvgSerializationContext, rawText: string): void {
	let text = rawText.replace(/[ \r\n\t]+/g, ' ');
	if (text === '') return;
	// Match Turndown's collapseWhitespace traversal: leading indentation is
	// dropped when no meaningful text precedes it, while one space after text
	// remains between inline SVG elements.
	if (text.startsWith(' ') && (context.lastTextValue === undefined || context.lastTextValue.endsWith(' '))) {
		text = text.slice(1);
	}
	if (text === '') return;
	context.chunks.push(escapeSvgText(text));
	context.lastTextChunkIndex = context.chunks.length - 1;
	context.lastTextValue = text;
}

/**
 * Serialize the sanitized SVG subtree deterministically. DOM implementations
 * disagree about whether empty SVG elements use `/>` or explicit end tags;
 * explicit end tags keep the Profile bridge output stable across linkedom and
 * JSDOM while preserving the DOM's sanitized attributes and text.
 */
function serializeSvgNode(node: Node, context: SvgSerializationContext): void {
	if (node.nodeType === 3 || node.nodeType === 4) {
		appendSvgText(context, node.nodeValue ?? '');
		return;
	}
	if (node.nodeType === 8) {
		context.chunks.push(`<!--${node.nodeValue ?? ''}-->`);
		return;
	}
	if (node.nodeType !== 1) return;
	const element = node as BridgeElement;
	const attributes = toStaticList(element.attributes)
		.map(attribute => ` ${attribute.name}="${escapeHtml(attribute.value)}"`)
		.join('');
	const tagName = element.tagName.toLowerCase();
	context.chunks.push(`<${tagName}${attributes}>`);
	for (const child of toStaticList(element.childNodes)) serializeSvgNode(child, context);
	context.chunks.push(`</${tagName}>`);
}

function serializeSvgElement(element: BridgeElement): string {
	const context: SvgSerializationContext = {
		chunks: [],
		lastTextChunkIndex: undefined,
		lastTextValue: undefined
	};
	serializeSvgNode(element, context);
	if (context.lastTextChunkIndex !== undefined) {
		const index = context.lastTextChunkIndex;
		const chunk = context.chunks[index];
		if (chunk !== undefined) context.chunks[index] = chunk.replace(/ $/, '');
	}
	return context.chunks.join('');
}

/** Preserve sanitized ordinary SVG markup through the DOM-free Profile path. */
function protectSvgElements(
	root: BridgeQueryRoot,
	contentHtml: string
): ReadonlyMap<string, string> {
	const restorations = new Map<string, string>();
	let index = 0;
	for (const svg of toStaticList(root.querySelectorAll('svg'))) {
		// A nested SVG is covered by its outer SVG token. Detached descendants
		// are also skipped after their ancestor has been replaced.
		if (svg.parentElement !== null && svg.parentElement.closest('svg') !== null) continue;
		if (svg.parentNode === null || isMathJaxSvg(svg) || isDecorativeTinySvg(svg)) continue;
		const token = `%%DEFSVG-${index}-TOKEN%%`;
		index += 1;
		if (contentHtml.includes(token)) continue;
		const owner = svg.ownerDocument;
		if (owner === null) continue;
		const markup = serializeSvgElement(svg);
		svg.replaceWith(owner.createTextNode(token));
		restorations.set(token, markup);
	}
	return restorations;
}

/** Restore protected bridge tokens in the rendered markdown. */
function restoreInlineTokens(markdown: string, restorations: ReadonlyMap<string, string>): string {
	let output = markdown;
	for (const [token, html] of restorations) {
		output = output.split(token).join(html);
	}
	return output;
}

/**
 * Legacy post-processing policies applied to the rendered markdown so the
 * Profile path keeps the legacy flavor's final normalization: leading title
 * heading removal, empty-link removal, exclamation/image spacing, blank-line
 * collapsing and blank quote-line run collapsing. Pure string functions.
 */
function applyLegacyPostProcessing(
	markdown: string,
	inlineRestorations: ReadonlyMap<string, string> = new Map()
): string {
	let output = markdown;
	const titleMatch = output.match(/^# .+\n+/);
	if (titleMatch !== null) {
		output = output.slice(titleMatch[0].length);
	}
	output = output.replace(/\n*(?<!!)\[]\([^)]+\)\n*/g, '');
	output = output.replace(/!(?=!\[|\[!\[)/g, '! ');
	// The legacy equation-table path emits adjacent display equations without
	// an empty paragraph between them. Profile block joining inserts one blank
	// line for every pair, so collapse only a fence immediately followed by
	// another display fence.
	output = output.replace(/(\$\$\n[\s\S]*?\n\$\$)\n\n(?=\$\$)/g, '$1\n');
	// A loose inline MathJax run is followed directly by its display equation
	// in the legacy renderer; its restored leading-space marker identifies this
	// narrow boundary without changing ordinary inline math paragraphs.
	output = output.replace(/^(%%DEFMATHJAX-SPACE-\d+-TOKEN%%[^\n]*)\n\n(?=\$\$)/gm, '$1\n');
	output = output.replace(/(  \n) (?=\*\*)/g, '$1');
	// Turndown keeps a following image directly adjacent to a fenced code
	// block; the Profile block joiner emits one extra blank line for this
	// narrow pair, so normalize only that legacy-specific sequence.
	output = output.replace(/(```[^\n]*\n[\s\S]*?```)(?:\n\n)(!\[)/g, '$1\n$2');
	output = output.replace(/\n{3,}/g, '\n\n');
	// Legacy list items keep a following fenced code block adjacent; only
	// remove the separator when the preceding line is an ordered-list item.
	output = output.replace(/^([ \t]*\d+\.\s+[^\n]*)\n\n(?=[ \t]*```[^\n]*\n)/gm, '$1\n');
	output = output.replace(BLANK_QUOTE_LINE_RUN, '$1');
	output = output.replace(/(%%DEFLAYOUT-BREAK-\d+-TOKEN%%) (?=\*\*)/g, '$1');
	output = restoreInlineTokens(output, inlineRestorations);
	return output.trim();
}

/** Metadata claims the bridge can lift from a `DefuddleResponse`-shaped bag. */
export interface ProfileMarkdownMetadataInput {
	title?: string;
	description?: string;
	author?: string;
	published?: string;
	site?: string;
}

function claim(key: MetadataClaim['key'], value: string | undefined): MetadataClaim | undefined {
	if (value === undefined || value === '') return undefined;
	return { key, value, source: 'legacy-engine', confidence: 1 };
}

/** Build deterministic metadata claims from legacy response fields. */
function metadataClaims(metadata: ProfileMarkdownMetadataInput | undefined): MetadataClaim[] {
	if (metadata === undefined) return [];
	const claims: MetadataClaim[] = [];
	for (const entry of [
		claim('title', metadata.title),
		claim('description', metadata.description),
		claim('author', metadata.author),
		claim('published', metadata.published),
		claim('site', metadata.site)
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
	/** all host marker keys found on reference elements */
	readonly refKeys: readonly string[];
}

/**
 * Extract footnote definitions from the legacy `#footnotes` section and
 * canonicalize their content into Profile nodes. Mutates only the private
 * tree: removes the leading marker `sup`, backlink anchors and the whole
 * `#footnotes` ordered list (its content lives on the profile's `footnotes`
 * collection now).
 */
function liftFootnotes(
	root: BridgeQueryRoot,
	claims: readonly MetadataClaim[],
	nodeIdSequence: NodeIdSequence
): FootnoteEvidence {
	const definitions: FootnoteDefinition[] = [];
	const refMap = new Map<string, string>();
	const refKeys: string[] = [];
	for (const ref of toStaticList(root.querySelectorAll('sup[id^="fnref:"]'))) {
		const id = ref.getAttribute('id');
		if (id === null) continue;
		const key = id.replace('fnref:', '').split('-')[0] ?? '';
		if (key !== '') refKeys.push(key);
	}
	// The legacy definition list: `ol` whose parent carries id "footnotes".
	const lists = toStaticList(root.querySelectorAll('ol')).filter((list) => {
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
			const itemIndex = definitions.length + 1;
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
			// Remove the leading sup marker and backlink anchors inside the li.
			for (const sup of toStaticList(item.querySelectorAll('sup'))) {
				if ((sup.textContent ?? '').trim() === (label ?? '')) sup.remove();
			}
			for (const anchor of toStaticList(item.querySelectorAll('a'))) {
				const href = anchor.getAttribute('href');
				if (href !== null && href.includes('#fnref')) anchor.remove();
			}
			const canonicalized = canonicalizeProfile(item, createStandardDomAdapter(), {
				onUnknownNode: standardDomAdapterUnknownHandler,
				metadata: { claims },
				nodeIdSequence
			});
			definitions.push({
				id: minted.id,
				...(label === undefined ? {} : { label: label.toLowerCase() }),
				content: canonicalized.root.children
			});
			if (label !== undefined) refMap.set(label.toLowerCase(), minted.id);
			// Legacy pages commonly mix positional references (`fnref:1`) with
			// labelled definitions (`fn:alpha`). Keep both aliases pointed at the
			// same minted definition so a label mismatch cannot drop the whole
			// footnote collection at the bridge boundary.
			refMap.set(String(itemIndex), minted.id);
		}
		list.remove();
	}
	return { definitions, refMap, refKeys };
}

/**
 * Pre-clean the private tree exactly where the legacy renderer applied DOM
 * removals before rendering: `wbr`, `style`/`script`, footnote backlink
 * anchors and task-list checkboxes (the checkbox marker has no Profile
 * representation).
 */
function preClean(root: BridgeQueryRoot): void {
	for (const tag of ['wbr', 'style', 'script']) {
		for (const el of toStaticList(root.querySelectorAll(tag))) el.remove();
	}
	for (const anchor of toStaticList(root.querySelectorAll('a'))) {
		const href = anchor.getAttribute('href');
		if (href !== null && href.includes('#fnref')) anchor.remove();
	}
	for (const input of toStaticList(root.querySelectorAll('input[type="checkbox"]'))) {
		input.remove();
	}
	// Callouts: the title subtree is presentation chrome (icon SVGs, fold
	// chevron) in the Profile path; its text is lifted into the safe
	// `data-callout-title` evidence marker first (RFC-5102 Story C: the
	// title is no longer unconditionally discarded) and the element is
	// then removed so only `.callout-content` (or the remainder) carries
	// content.
	for (const callout of toStaticList(root.querySelectorAll('[data-callout]'))) {
		const title = callout.querySelector('.callout-title');
		if (title !== null) {
			const inner = title.querySelector('.callout-title-inner');
			if (inner !== null && callout.getAttribute('data-callout-title') === null) {
				const text = (inner.textContent ?? '').trim();
				if (text !== '') callout.setAttribute('data-callout-title', text);
			}
			title.remove();
		}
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
			/** Host inline-token restorations for the legacy markdown post-processor. */
			readonly inlineRestorations: ReadonlyMap<string, string>;
		}
	| { readonly status: 'failure'; readonly issues: readonly ExporterValidationIssue[] };

export function buildValidatedContentProfile(
	doc: BridgeDocument,
	contentHtml: string,
	metadata?: ProfileMarkdownMetadataInput
): ContentProfileBuildResult {
	if (contentHtml === '') {
		return { status: 'failure', issues: [{ code: 'not-an-object' as const, path: '$', message: 'no content extracted' }] };
	}
	const claims = metadataClaims(metadata);
	const fragment = parseHTML(doc, contentHtml) as DocumentFragment;
	const layoutBreakRestorations = protectLayoutTableBreaks(fragment, contentHtml);
	preClean(fragment);
	const subRestorations = protectTextSubElements(fragment, contentHtml);
	// Must run before `liftFootnotes`: footnote-marker `sup`s are skipped by
	// the guard above and stay in place for the `fnref:` evidence lift.
	const supRestorations = protectTextSupElements(fragment, contentHtml);
	const xArticleEmptyBlockRestorations = protectXArticleEmptyBlocks(fragment, contentHtml);
	const vimeoIframeRestorations = protectVimeoIframes(fragment, contentHtml);
	const tableCodeRestorations = protectTableCellCodeBlocks(fragment, contentHtml);
	const svgRestorations = protectSvgElements(fragment, contentHtml);
	const dataImageRestorations = protectDataImages(fragment, contentHtml);
	const looseMathJaxRestorations = protectLooseMathJaxLeadingSpaces(fragment, contentHtml);
	const inlineRestorations = new Map<string, string>([
		...subRestorations,
		...supRestorations,
		...xArticleEmptyBlockRestorations,
		...vimeoIframeRestorations,
		...tableCodeRestorations,
		...svgRestorations,
		...dataImageRestorations,
		...layoutBreakRestorations,
		...looseMathJaxRestorations
	]);
	/**
	 * RFC-5102 Story C: one shared node-id sequence spans the footnote
	 * subtree runs and the main content run, so every node minted for this
	 * Profile (definition contents and main tree) is globally unique — the
	 * exporter validator fails closed on duplicate node ids.
	 */
	const nodeIdSequence = createNodeIdSequence();
	const evidence = liftFootnotes(fragment, claims, nodeIdSequence);
	const attachDefinitions =
		evidence.definitions.length > 0 &&
		evidence.refKeys.every((key) => evidence.refMap.has(key) || key === '');
	const result = canonicalizeProfile(fragment, createStandardDomAdapter({
		footnoteRefMap: evidence.refMap
	}), {
		onUnknownNode: standardDomAdapterUnknownHandler,
		metadata: { claims },
		nodeIdSequence,
		...(attachDefinitions ? { footnotes: evidence.definitions } : {})
	});
	const validated = validateExporterProfile(result.profile);
	if (validated.status !== 'success') {
		return { status: 'failure', issues: validated.issues };
	}
	return { status: 'success', profile: validated.profile, inlineRestorations };
}

/**
 * Convert one normalized HTML string into legacy-flavor markdown through the
 * Profile boundary (canonicalize → validate → registry export). `doc` is any
 * standard `Document` implementation used only to parse the private tree.
 */
export function renderMarkdownThroughProfile(
	doc: BridgeDocument,
	contentHtml: string,
	metadata?: ProfileMarkdownMetadataInput
): string {
	const built = buildValidatedContentProfile(doc, contentHtml, metadata);
	if (built.status !== 'success') return '';
	const outcome = runRegisteredExporter(
		BUILT_IN_EXPORTER_REGISTRY,
		built.profile,
		'markdown'
	);
	if (outcome.status === 'failure') return '';
	return applyLegacyPostProcessing(outcome.output, built.inlineRestorations);
}
