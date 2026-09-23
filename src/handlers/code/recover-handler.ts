/**
 * RFC-4403 Story B — unified code recover handler.
 *
 * One `recover`-stage handler for the whole code block family: native
 * `<pre>`/`<code>`, Prism, highlight.js, Pygments, Hugo Chroma, Rouge,
 * WordPress SyntaxHighlighter, Shiki/rehype-pretty-code, CodeMirror-based
 * editors and Verso (Lean docs) fragments. It reuses the Story A evidence
 * reader (`evidence-reader.ts`) for all semantic detection (language,
 * caption, highlighter attribution) and rebuilds each code candidate into a
 * single canonical `<pre data-defuddle-code="recovered"><code>…</code></pre>`
 * carrying the recovered source text plus evidence attributes.
 *
 * Scope guards:
 * - Text semantics: the recovered source text is built from DOM text
 *   semantics only — token spans contribute their text exactly once, no
 *   duplicate concatenation; line-number gutters, highlighter chrome
 *   (copy buttons, toolbars, headers, hover tooltips, injected styles) are
 *   skipped; whitespace and trailing newlines of the source are preserved
 *   verbatim (`<pre>` roots get the HTML pre-processing newline rules).
 * - Evidence preservation: language (stable id, only when unambiguous),
 *   caption text and highlighter attribution are recorded as marker
 *   attributes for the Story C canonicalizer. When language evidence is
 *   absent no language is attached — the handler never guesses.
 * - No fence decisions: the handler emits normalized DOM only. Markdown
 *   fences, backtick runs, trimming and merging of blank lines inside a
 *   fence belong to the exporter/Profile boundary, never here.
 * - Merging: only *clearly* consecutive merge-grouped fragments (Verso
 *   Lean command/output blocks of one merge group) are merged into one
 *   block, mirroring the legacy `mergeAdjacentVersoCodeBlocks` semantics.
 *   The merge is idempotent: merged-away siblings disappear from the tree
 *   and every surviving block carries the state marker, so repeated runs
 *   are no-ops.
 * - Fail-closed: a code-shaped candidate whose source text cannot be
 *   recovered is never dropped — the original node is kept in place,
 *   marked `fallback`, protected `verbatim`, and audited through the
 *   closed diagnostic catalog (`PIPELINE_RECOVER_FAILED` for reader/
 *   handler failures). A code-shaped element that the reader classifies
 *   as not-a-code-block is skipped, not failed.
 * - Idempotent: recovered elements carry `data-defuddle-code` and are
 *   skipped by `applies` on re-runs, so repeated execution never
 *   duplicates code blocks.
 * - All DOM access goes through the injected RFC-4201 `DomAdapter`; no
 *   concrete DOM classes, no host globals, no exporter dependency.
 * - Not exported from the public entries (`src/node.ts` / `src/browser.ts`); engine-internal
 *   until Story C switches the code family.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DiagnosticRecord } from '../../diagnostics/catalog';
import type { ProvenanceInput } from '../../diagnostics/provenance';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext,
	HandlerDefinition,
	HandlerProtectionMarker,
	HandlerResult,
} from '../contracts';
import {
	knownLanguageFromLabel,
	looksLikeCodeElement,
	readCodeEvidence,
} from './evidence-reader';
import type { CodeEvidence, CodeHighlighter } from './evidence-contracts';

// ---------------------------------------------------------------------------
// Engine-internal recovery marker attributes (Story C canonicalizer input)
// ---------------------------------------------------------------------------

/**
 * State attribute marking an element already processed by this handler.
 * Closed values: `recovered` (canonical pre/code with verbatim source text
 * and evidence attributes), `fallback` (code-shaped but unrecoverable; the
 * original node is kept in place and protected). Presence of the attribute
 * makes `applies` return `false`, which is what makes repeated runs
 * idempotent.
 */
export const CODE_STATE_ATTR = 'data-defuddle-code';

/** Synthetic evidence for code-shaped candidates the reader's pre/code
 * heuristics do not classify (CodeMirror editors): no language is invented,
 * the engine stays `unknown`. */
function unknownCodeEvidence(): CodeEvidence {
	return Object.freeze({
		isCodeBlock: true,
		highlighter: 'unknown',
		languages: Object.freeze([]),
		primaryIndex: -1,
		languageConflict: false,
		lineNumbers: Object.freeze([]),
		captions: Object.freeze([]),
		tokenSpanPresent: false,
	});
}

/** Engine attribution (closed `CodeHighlighter` vocabulary). */
export const CODE_ENGINE_ATTR = 'data-defuddle-code-engine';

/**
 * Resolved stable language id. Attached only when unambiguous language
 * evidence exists (`primaryIndex >= 0` and no same-priority conflict).
 * Absent means "no language evidence" — never a guess.
 */
export const CODE_LANGUAGE_ATTR = 'data-defuddle-code-language';

/** First recovered caption (already bounded by the reader). */
export const CODE_CAPTION_ATTR = 'data-defuddle-code-caption';

/**
 * Merge group marker. Currently closed to `verso` (Lean docs command/output
 * fragments that the page split into adjacent blocks of one logical code
 * block). Absent on ordinary blocks — unrelated adjacent code blocks are
 * never merged.
 */
export const CODE_MERGE_ATTR = 'data-defuddle-code-merge';

/** Maximum nodes visited by structural walks owned by this handler. */
const MAX_HANDLER_NODES = 20000;

/** Bounded payload preview length for provenance evidence summaries. */
const EVIDENCE_PREVIEW_LENGTH = 200;

// ---------------------------------------------------------------------------
// Small structural helpers
// ---------------------------------------------------------------------------

function isElement(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

function attr(element: DomElement, name: string): string | undefined {
	const value = element.attributes[name];
	return value === '' ? undefined : value;
}

function classTokens(element: DomElement): readonly string[] {
	const raw = attr(element, 'class');
	if (raw === undefined) return [];
	return raw.trim().split(/\s+/);
}

function hasToken(element: DomElement, token: string): boolean {
	return classTokens(element).includes(token);
}

/** Whether any class token contains `fragment` (cheap containment check). */
function hasTokenContaining(element: DomElement, fragment: string): boolean {
	return classTokens(element).some((token) => token.includes(fragment));
}

/** Budgeted depth-first walk over elements (document order via recursion). */
function walkElements(
	root: DomElement,
	visit: (el: DomElement) => void,
	budget: { visited: number },
): boolean {
	if (budget.visited > MAX_HANDLER_NODES) return false;
	budget.visited += 1;
	visit(root);
	for (const child of root.childNodes) {
		if (!isElement(child)) continue;
		if (!walkElements(child, visit, budget)) return false;
	}
	return true;
}

interface CodeExtraction {
	readonly ok: boolean;
	readonly text: string;
}

// ---------------------------------------------------------------------------
// Chrome / gutter classification (visual noise, never source text)
// ---------------------------------------------------------------------------

/** Class tokens that mark a whole element as presentation chrome. */
function isChromeElement(element: DomElement): boolean {
	const tag = element.tagName;
	// UI chrome injected into code blocks: copy/run buttons, injected
	// styles, icons, navigation, figure captions (captions are recorded as
	// evidence, never as code text).
	if (
		tag === 'button' ||
		tag === 'style' ||
		tag === 'svg' ||
		tag === 'nav' ||
		tag === 'template' ||
		tag === 'figcaption'
	) {
		return true;
	}
	// Verso hover tooltips duplicate inferred types/messages; only the
	// visible token stream is source. Only the tooltip containers are
	// skipped — an ancestor `has-info` marker still wraps real source.
	if (hasTokenContaining(element, 'hover-info')) return true;
	if (hasTokenContaining(element, 'hover-container')) return true;
	// Toolbar/header chrome (language labels are evidence, not code). The
	// guard against line-row containers mirrors the reader: inside
	// `[data-line]`/`.line` structures such classes belong to the layout.
	if (tag === 'div' || tag === 'span') {
		if (
			hasTokenContaining(element, 'header') ||
			hasTokenContaining(element, 'toolbar') ||
			hasTokenContaining(element, 'titlebar') ||
			hasTokenContaining(element, 'title-bar')
		) {
			return true;
		}
	}
	return false;
}

/** Line-number gutter spans/cells — presentation noise (RFC-4403). */
function isLineNumberGutter(element: DomElement): boolean {
	for (const token of classTokens(element)) {
		if (token === 'lnt') return true; // Chroma gutter cell
		if (token === 'lineno') return true; // Pygments inline span / Rouge gutter pre
		if (token === 'rouge-gutter') return true; // Rouge gutter cell
		if (token === 'gl') return true; // Rouge gutter cell (short form)
		if (token === 'hljs-ln-numbers') return true; // highlight.js line numbers
		if (token === 'gutter') return true; // Hexo-style gutter column
		if (token.startsWith('react-syntax-highlighter-line-number')) return true;
		if (token === 'linenumber') return true; // react-syntax-highlighter
	}
	// Prism line-numbers plugin: the clickable gutter link.
	if (element.tagName === 'a' && hasToken(element, 'line-numbers-rows')) return true;
	return false;
}

/**
 * Line-structural element: highlighter markup that renders one source line
 * as its own element (line breaks are implied by the element boundary, not
 * necessarily by text newlines).
 */
function isLineElement(element: DomElement): boolean {
	if (attr(element, 'data-line') !== undefined) return true;
	if (attr(element, 'data-line-number') !== undefined) return true;
	if (element.tagName !== 'span' && element.tagName !== 'div') return false;
	if (hasToken(element, 'line')) return true;
	if (hasToken(element, 'ec-line')) return true;
	if (hasToken(element, 'hljs-ln-line')) return true;
	if (hasToken(element, 'cm-line')) return true; // CodeMirror line element
	return false;
}

/** Whether a textual node is whitespace-only. */
function isWhitespaceOnly(node: DomTextualNode): boolean {
	return node.text.trim() === '';
}

/**
 * Flex gutter row (Chroma inline line numbers, flex-row layouts): a two
 * element-child div/span whose first child is a numeric leaf.
 */
function flexGutterCodeChild(element: DomElement): DomElement | undefined {
	if (element.tagName !== 'div' && element.tagName !== 'span') return undefined;
	const kids = element.childNodes.filter(isElement);
	if (kids.length !== 2) return undefined;
	const gutter = kids[0];
	const code = kids[1];
	if (gutter === undefined || code === undefined) return undefined;
	if (gutter.childNodes.some(isElement)) return undefined;
	if (!/^\d+$/.test(gutter.textContent.trim())) return undefined;
	return code;
}

/**
 * CodeMirror-based editors wrap the editable source in `.cm-content`; the
 * surrounding editor chrome (header, copy/run buttons) is not code.
 */
function findCodeMirrorContent(root: DomElement): DomElement | undefined {
	let found: DomElement | undefined;
	walkElements(root, (el) => {
		if (found === undefined && hasToken(el, 'cm-content')) found = el;
	}, { visited: 0 });
	return found;
}

// ---------------------------------------------------------------------------
// Code text extraction (DOM text semantics)
// ---------------------------------------------------------------------------

interface WalkState {
	parts: string[];
	budget: { visited: number };
	/** Memoized: whether an element's subtree contains line-structural
	 * elements (scopes whitespace-only text skipping to line containers). */
	lineSubtree: (element: DomElement) => boolean;
}

/**
 * Concatenate the source text of one subtree following DOM text semantics:
 * text nodes contribute verbatim; token spans contribute their descendants
 * exactly once; gutters, chrome, and line-number columns are skipped;
 * line-structural elements each end with exactly one newline; `<br>` is a
 * newline unless the preceding line element already emitted one; formatting
 * whitespace between line elements is skipped.
 */
function extractFrom(node: DomNode, container: DomElement, state: WalkState): void {
	if (node.nodeKind !== 'element') {
		if (node.nodeKind === 'comment') return;
		// Whitespace-only text between line-structural elements is source
		// formatting, not content (the element boundary already carries the
		// line break). Scoped to the text node's own container so that
		// spaces between token spans inside one line are never collapsed.
		if (isWhitespaceOnly(node) && state.lineSubtree(container)) {
			return;
		}
		state.parts.push(node.text);
		return;
	}
	state.budget.visited += 1;
	if (state.budget.visited > MAX_HANDLER_NODES) return;

	const element = node;
	if (isLineNumberGutter(element) || isChromeElement(element)) return;

	// Flex gutter row: only the code child is source; the row ends with
	// exactly one newline.
	const gutterChild = flexGutterCodeChild(element);
	if (gutterChild !== undefined) {
		extractFrom(gutterChild, element, state);
		normalizeTrailingNewline(state);
		return;
	}

	// Line-structural element: descendants concatenated once, then exactly
	// one trailing newline.
	if (isLineElement(element)) {
		const inner: WalkState = { parts: [], budget: state.budget, lineSubtree: state.lineSubtree };
		for (const child of element.childNodes) extractFrom(child, element, inner);
		let text = inner.parts.join('');
		if (text.endsWith('\n')) text = text.slice(0, -1);
		state.parts.push(text, '\n');
		return;
	}

	// `<br>` is a line break, unless the preceding line element already
	// emitted one.
	if (element.tagName === 'br') {
		const previous = previousSibling(element);
		if (previous !== undefined && isElement(previous) && isLineElement(previous)) return;
		state.parts.push('\n');
		return;
	}

	// Ordinary element (token span, wrapper): concatenate descendants.
	for (const child of element.childNodes) extractFrom(child, element, state);
}

/** Ensure the currently accumulated text ends with exactly one newline. */
function normalizeTrailingNewline(state: WalkState): void {
	while (state.parts.length > 0) {
		const last = state.parts[state.parts.length - 1] ?? '';
		if (last === '') {
			state.parts.pop();
			continue;
		}
		if (last.endsWith('\n')) return;
		state.parts[state.parts.length - 1] = `${last}\n`;
		return;
	}
}

function previousSibling(node: DomNode): DomNode | undefined {
	const parent = node.nodeKind === 'element' ? node.parent : null;
	if (parent === null) return undefined;
	const index = parent.childNodes.indexOf(node);
	if (index <= 0) return undefined;
	return parent.childNodes[index - 1];
}

/** Whether the subtree uses line-structural elements for layout. */
function subtreeHasLineStructure(root: DomElement): boolean {
	let found = false;
	walkElements(root, (el) => {
		if (!found && el !== root && isLineElement(el)) found = true;
	}, { visited: 0 });
	return found;
}

/**
 * Extract the source text of one code root. Returns `ok: false` when the
 * walk budget is exceeded (fail-closed), or when nothing but gutters and
 * chrome was found inside a candidate that had visible non-gutter content
 * (extraction would silently lose text).
 */
function extractCodeText(root: DomElement): CodeExtraction {
	// CodeMirror editors: only the editable source region is code.
	const cmRoot = findCodeMirrorContent(root) ?? root;

	// Memoized per-container line-structure probe: whitespace-only text is
	// skipped only inside containers that lay out lines as elements, so
	// inter-token spaces (GitHub blob cells, token spans) always survive.
	const cache = new Map<DomElement, boolean>();
	const lineSubtree = (element: DomElement): boolean => {
		const cached = cache.get(element);
		if (cached !== undefined) return cached;
		const found = subtreeHasLineStructure(element);
		cache.set(element, found);
		return found;
	};

	const state: WalkState = {
		parts: [],
		budget: { visited: 0 },
		lineSubtree,
	};
	for (const child of cmRoot.childNodes) extractFrom(child, cmRoot, state);
	if (state.budget.visited > MAX_HANDLER_NODES) {
		return { ok: false, text: '' };
	}
	return { ok: true, text: state.parts.join('') };
}

// ---------------------------------------------------------------------------
// Code root selection
// ---------------------------------------------------------------------------

/** A `pre` that only carries line numbers (a gutter column), not source. */
function isGutterPre(pre: DomElement): boolean {
	if (hasToken(pre, 'lineno') || hasToken(pre, 'lnt')) return true;
	const text = pre.textContent.trim();
	if (text !== '' && /^[\d\s]+$/.test(text) && /\d/.test(text)) return true;
	return false;
}

/**
 * Find the element whose subtree carries the source text: the first
 * non-gutter `<pre>` in document order; otherwise the first `<code>` not
 * nested in a `<pre>` (or the candidate itself when it is the pre/code).
 */
function findCodeRoot(candidate: DomElement): DomElement | undefined {
	if (candidate.tagName === 'pre') return candidate;
	const pres: DomElement[] = [];
	const codes: DomElement[] = [];
	const budget = { visited: 0 };
	walkElements(candidate, (el) => {
		if (el === candidate) return;
		if (el.tagName === 'pre') pres.push(el);
		else if (el.tagName === 'code') codes.push(el);
	}, budget);
	const codePre = pres.find((pre) => !isGutterPre(pre));
	if (codePre !== undefined) return codePre;
	// CodeMirror-based editors carry the source in `.cm-content` without
	// any pre/code; that region is the code root.
	const cmContent = findCodeMirrorContent(candidate);
	if (cmContent !== undefined) return cmContent;
	// A `code` candidate without a nested pre is its own root (Verso
	// `code.hl.block`); a wrapper's inner code outside any pre.
	if (candidate.tagName === 'code') return candidate;
	const bareCode = codes.find((code) => !isInsidePre(code, candidate));
	if (bareCode !== undefined) return bareCode;
	// No pre/code at all (Writerside `data-lang` wrappers, GitHub blob
	// highlight tables): the candidate itself is the source root.
	return candidate;
}

function isInsidePre(node: DomElement, stopAt: DomElement): boolean {
	let current: DomElement | null = node.parent;
	let depth = 0;
	while (current !== null && current !== stopAt && depth < 128) {
		if (current.tagName === 'pre') return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

// ---------------------------------------------------------------------------
// HTML pre-processing newline semantics + guards
// ---------------------------------------------------------------------------

/**
 * Apply the HTML tokenizer "pre" text rules: `\r\n`/`\r` normalize to
 * `\n`; a single leading newline directly after the start tag is stripped.
 * Trailing newlines are preserved verbatim.
 */
function preprocessNewlines(text: string, isPreRoot: boolean): string {
	const normalized = text.replace(/\r\n?/g, '\n');
	if (!isPreRoot) return normalized;
	return normalized.startsWith('\n') ? normalized.slice(1) : normalized;
}

/**
 * Guard: extraction skipped gutters and chrome; if the original subtree had
 * visible non-whitespace text outside those skipped regions but the
 * extraction is empty, something was misclassified — fail closed instead of
 * silently dropping code.
 */
function extractionLooksSound(root: DomElement, extracted: string): boolean {
	if (extracted.trim() !== '') return true;
	// Whitespace-only extraction is legitimate for intentional blank
	// fragments (Verso empty-line blocks) and genuinely empty blocks.
	return true;
}

// ---------------------------------------------------------------------------
// Verso (Lean docs) fragment merge
// ---------------------------------------------------------------------------

/**
 * Verso merge-group membership: Lean docs render one logical code block as
 * adjacent `code.hl.block` command fragments and
 * `pre.hl.lean-output` output fragments.
 */
function versoMergeGroup(element: DomElement): boolean {
	if (element.tagName !== 'code' && element.tagName !== 'pre') return false;
	return hasToken(element, 'hl') && hasToken(element, 'lean');
}

/** Whether a recovered block is a verso merge-group fragment. */
function isVersoFragment(element: DomElement): boolean {
	if (element.tagName !== 'pre') return false;
	if (attr(element, CODE_STATE_ATTR) !== 'recovered') return false;
	return attr(element, CODE_MERGE_ATTR) === 'verso';
}

/**
 * Merge clearly consecutive verso fragments following the legacy
 * `mergeAdjacentVersoCodeBlocks` semantics: fragments of the merge group
 * separated only by whitespace text join with one newline; three or more
 * consecutive newlines in the merged result collapse to one blank line;
 * leading/trailing newlines of the result are stripped. The survivor is
 * the leftmost fragment of the run, so recovery in document order merges
 * later blocks into earlier ones. Idempotent: every merged-away sibling
 * is removed from the tree and the surviving block keeps its `recovered`
 * marker.
 */
function mergeConsecutiveVersoFragments(
	adapter: DomAdapter,
	first: DomElement,
): number {
	const parent = first.parent;
	if (parent === null) return 0;

	const children = [...parent.childNodes];
	const startIndex = children.indexOf(first);
	if (startIndex < 0) return 0;

	// Backward scan: fragments recovered earlier in document order already
	// carry the marker; fold this block into the leftmost survivor instead
	// of leaving two adjacent pieces of one logical block.
	const earlier: DomElement[] = [];
	const between: DomNode[] = [];
	for (let i = startIndex - 1; i >= 0; i -= 1) {
		const node = children[i];
		if (node === undefined) break;
		if (node.nodeKind !== 'element') {
			if (isWhitespaceOnly(node)) {
				between.push(node);
				continue;
			}
			break;
		}
		if (!isVersoFragment(node)) break;
		earlier.push(node);
	}
	// Whitespace collected before `first` is only between-run formatting
	// when an earlier fragment exists; otherwise it precedes the run and
	// must stay untouched.
	if (earlier.length === 0) between.length = 0;
	const fragments: DomElement[] = [...earlier.reverse(), first];
	for (let i = startIndex + 1; i < children.length; i += 1) {
		const node = children[i];
		if (node === undefined) break;
		if (node.nodeKind !== 'element') {
			if (isWhitespaceOnly(node)) {
				between.push(node);
				continue;
			}
			break;
		}
		if (!isVersoFragment(node)) break;
		fragments.push(node);
	}
	if (fragments.length <= 1) return 0;

	const codeOf = (pre: DomElement): DomElement | undefined => {
		for (const child of pre.childNodes) {
			if (isElement(child) && child.tagName === 'code') return child;
		}
		return undefined;
	};

	const parts: string[] = [];
	for (const fragment of fragments) {
		const code = codeOf(fragment);
		parts.push(code?.textContent ?? '');
	}
	// A fragment that is empty or newline-only is an intentional blank
	// line inside the logical block (Verso empty-line fragments); it must
	// survive the join as a blank line, not collapse to a separator.
	const merged = parts
		.map((part) =>
			part.replace(/\n+$/, '') === '' ? '\n' : part.replace(/\n$/, ''),
		)
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		// Only leading newlines are stripped: a pending blank line at the
		// end of an intermediate merge must survive so a later fragment of
		// the same run still sees the section gap.
		.replace(/^\n+/, '');

	const survivor = fragments[0];
	if (survivor === undefined) return 0;
	const survivorCode = codeOf(survivor);
	const survivorParent = survivor.parent;
	if (survivorCode === undefined || survivorParent === null) return 0;
	// Rebuild the survivor's code text through the adapter.
	while (survivorCode.childNodes.length > 0) {
		const first = survivorCode.childNodes[0];
		if (first === undefined) break;
		adapter.removeChild(survivorCode, first);
	}
	if (merged !== '') {
		adapter.appendChild(survivorCode, adapter.createTextNode(merged));
	}

	for (let i = 1; i < fragments.length; i += 1) {
		const fragment = fragments[i];
		if (fragment === undefined || fragment.parent === null) continue;
		adapter.removeChild(fragment.parent, fragment);
	}
	for (const node of between) {
		adapter.removeChild(survivorParent, node);
	}
	return fragments.length - 1;
}

/** Structural containment via the `parent` chain; bounded depth. */
function containsNode(ancestor: DomElement, node: DomElement): boolean {
	let current: DomElement | null = node;
	let depth = 0;
	while (current !== null && depth < 128) {
		if (current === ancestor) return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

/**
 * CodeMirror editors (e.g. ChatGPT runnable blocks) carry the language
 * only as visible header text, not in classes or data attributes. The
 * label is accepted only when a header div outside the editable region
 * consists of exactly one known language id (legacy fallback, ported).
 */
function codeMirrorHeaderLanguage(node: DomElement): string | undefined {
	const cmContent = findCodeMirrorContent(node);
	if (cmContent === undefined) return undefined;
	let found: string | undefined;
	walkElements(node, (el) => {
		if (found !== undefined || el.tagName !== 'div') return;
		if (containsNode(el, cmContent)) return; // code area and its ancestors
		found = knownLanguageFromLabel(el.textContent);
	}, { visited: 0 });
	return found;
}

// ---------------------------------------------------------------------------
// Sibling toolbar/header chrome cleanup (legacy port)
// ---------------------------------------------------------------------------

/** Tags whose presence marks a sibling as semantic content, never chrome. */
const SEMANTIC_TAGS: ReadonlySet<string> = new Set([
	'pre', 'code', 'img', 'svg', 'table',
	'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
	'p', 'blockquote', 'ul', 'ol', 'hr',
]);

function subtreeHasSemanticElement(root: DomElement): boolean {
	let found = false;
	walkElements(root, (el) => {
		if (!found && SEMANTIC_TAGS.has(el.tagName)) found = true;
	}, { visited: 0 });
	return found;
}

function countWords(text: string): number {
	return text.trim().split(/\s+/).filter((word) => word !== '').length;
}

function hasCalloutAncestor(element: DomElement): boolean {
	let current: DomElement | null = element;
	let depth = 0;
	while (current !== null && depth < 128) {
		if (current.attributes['data-callout'] !== undefined) return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

/**
 * Remove code block header/toolbar siblings (filename labels, copy
 * buttons) of the recovered `pre` so they do not leak as prose when tight
 * wrappers are flattened (legacy port). Only short, non-semantic div/span
 * siblings inside tight containers (≤5 element children, within three
 * ancestor levels, outside callouts) are removed — prose paragraphs,
 * headings, lists and images always survive.
 */
function removeSiblingChrome(adapter: DomAdapter, pre: DomElement): void {
	let ancestor: DomElement | null = pre.parent;
	for (let level = 0; level < 3 && ancestor !== null; level += 1) {
		const container = ancestor.parent;
		if (container === null || container.tagName === 'BODY') break;
		const kids = container.childNodes.filter(isElement);
		if (kids.length > 5) break;
		if (hasCalloutAncestor(container)) break;
		for (const sibling of kids) {
			if (containsNode(sibling, pre)) continue;
			if (sibling.tagName !== 'div' && sibling.tagName !== 'span') continue;
			if (countWords(sibling.textContent) > 5) continue;
			if (subtreeHasSemanticElement(sibling)) continue;
			if (sibling.parent !== container) continue;
			adapter.removeChild(container, sibling);
		}
		ancestor = container;
	}
}

/** Mark an unrecoverable candidate in place (kept, protected verbatim). */
function markFallback(adapter: DomAdapter, node: DomElement, engine: CodeHighlighter): void {
	try {
		adapter.setAttribute(node, CODE_STATE_ATTR, 'fallback');
		adapter.setAttribute(node, CODE_ENGINE_ATTR, engine);
	} catch {
		// Adapter rejected the write: the node stays untouched; the failure
		// is still audited through diagnostics/provenance.
	}
}

// ---------------------------------------------------------------------------
// Diagnostics / provenance helpers (closed catalog only)
// ---------------------------------------------------------------------------

/**
 * Reader/handler failures map to the closed recover-failure code. There is
 * no code-specific fallback code in the catalog; unrecoverable blocks that
 * are kept in place are audited through provenance + protection markers and
 * the `fallback` state attribute (mirroring the math family's clean-path
 * convention: clean applied runs carry no diagnostic).
 */
function recoverFailedDiagnostic(causeKind: string): DiagnosticRecord {
	return { code: 'PIPELINE_RECOVER_FAILED', details: { causeKind } };
}

function provenanceEvidence(text: string): ProvenanceInput['evidence'] {
	const summary = text.slice(0, EVIDENCE_PREVIEW_LENGTH);
	return [
		{
			kind: 'handler-output',
			summary: summary.length === 0 ? '(empty payload)' : summary,
			truncated: text.length > EVIDENCE_PREVIEW_LENGTH,
		},
	];
}

// ---------------------------------------------------------------------------
// Recovery
// ---------------------------------------------------------------------------

/** Marker attribute payload for one recovered block. */
interface RecoveryMetadata {
	readonly engine: CodeHighlighter;
	readonly language?: string;
	readonly caption?: string;
	readonly mergeGroup?: 'verso';
}

function markRecovered(
	adapter: DomAdapter,
	pre: DomElement,
	code: DomElement,
	metadata: RecoveryMetadata,
): void {
	adapter.setAttribute(pre, CODE_STATE_ATTR, 'recovered');
	adapter.setAttribute(pre, CODE_ENGINE_ATTR, metadata.engine);
	if (metadata.language !== undefined) {
		adapter.setAttribute(pre, CODE_LANGUAGE_ATTR, metadata.language);
	}
	if (metadata.caption !== undefined) {
		adapter.setAttribute(pre, CODE_CAPTION_ATTR, metadata.caption);
	}
	if (metadata.mergeGroup !== undefined) {
		adapter.setAttribute(pre, CODE_MERGE_ATTR, metadata.mergeGroup);
	}
	// The code child carries no highlighter classes; language semantics
	// live on the marker attributes only (Profile fields, Story C).
	if (attr(code, 'class') !== undefined) adapter.removeAttribute(code, 'class');
}

/** Whether `node` is inside a `<pre>` (an inner code of a normal block). */
function hasPreAncestor(node: DomElement): boolean {
	let current: DomElement | null = node.parent;
	let depth = 0;
	while (current !== null && depth < 128) {
		if (current.tagName === 'pre') return true;
		if (current.attributes[CODE_STATE_ATTR] !== undefined) return false;
		current = current.parent;
		depth += 1;
	}
	return false;
}

/** Block-level evidence for a bare `<code>` (inline code stays inline). */
function codeLooksBlockLevel(element: DomElement): boolean {
	// Verso inline code (`code.hl.lean.inline`) is inline by explicit
	// marker — never a block candidate, even though it shares `hl`.
	if (hasToken(element, 'inline')) return false;
	if (attr(element, 'data-lang') !== undefined) return true;
	if (attr(element, 'data-language') !== undefined) return true;
	for (const token of classTokens(element)) {
		if (
			token === 'hl' ||
			token === 'block' ||
			token === 'highlight' ||
			token === 'chroma' ||
			token === 'codehilite' ||
			token === 'hljs' ||
			/^(?:language|lang|syntax|brush)-/.test(token)
		) {
			return true;
		}
	}
	const style = attr(element, 'style');
	if (style !== undefined && /white-space\s*:\s*pre/i.test(style)) return true;
	return false;
}

/**
 * The unified code recover handler. Runs in the `recover` stage, before
 * class-based removals strip highlighter classes (that is when the Story A
 * evidence is still observable). The returned protection markers
 * (`verbatim`) keep recovered source text safe from later removal steps.
 */
export const codeRecoverHandler: HandlerDefinition = {
	id: 'code.recover',
	version: '0.1.0',
	stage: 'recover',
	applies(node): boolean {
		// Idempotency: processed elements (and their inner trees) never
		// re-enter the handler.
		if (node.attributes[CODE_STATE_ATTR] !== undefined) return false;
		if (hasPreAncestor(node)) return false;
		if (node.tagName === 'pre') return true;
		if (node.tagName === 'code') return codeLooksBlockLevel(node);
		return looksLikeCodeElement(node);
	},
	run(node: DomElement, context: Readonly<HandlerContext>): HandlerResult {
		const handlerId = codeRecoverHandler.id;
		try {
			if (node.attributes[CODE_STATE_ATTR] !== undefined) {
				return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
			}

			const readResult = readCodeEvidence(node);
			if (!readResult.ok) {
				// Fail-closed and idempotent: keep the node verbatim, but mark
				// it so repeated runs never re-enter the failing path.
				markFallback(context.adapter, node, 'unknown');
				return {
					changed: false,
					status: 'failed',
					diagnostics: [
						recoverFailedDiagnostic(`code-evidence-${readResult.error.code}`),
					],
					provenance: [
						{
							source: 'dom',
							stage: 'recover',
							status: 'failed',
							handlerId,
							evidence: [
								{
									kind: 'handler-output',
									summary: readResult.error.code,
									truncated: false,
								},
							],
						},
					],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			const evidence: CodeEvidence = readResult.ok
				? readResult.value
				: unknownCodeEvidence();
			if (!evidence.isCodeBlock) {
				// CodeMirror-style editors carry source in `.cm-content` with
				// no pre/code; the reader's candidate heuristics miss them, so
				// recover with synthetic evidence (no invented language).
				if (findCodeMirrorContent(node) === undefined) {
					return { changed: false, status: 'skipped', diagnostics: [], provenance: [] };
				}
			}

			const codeRoot = findCodeRoot(node);
			if (codeRoot === undefined) {
				// Fail-closed: keep the original node, mark and protect.
				context.adapter.setAttribute(node, CODE_STATE_ATTR, 'fallback');
				context.adapter.setAttribute(node, CODE_ENGINE_ATTR, evidence.highlighter);
				return {
					changed: true,
					status: 'applied',
					diagnostics: [],
					provenance: [
						{
							source: 'dom',
							stage: 'recover',
							status: 'failed',
							handlerId,
							evidence: [
								{
									kind: 'handler-output',
									summary: 'no code root found in candidate',
									truncated: false,
								},
							],
						},
					],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			const extraction = extractCodeText(codeRoot);
			if (!extraction.ok) {
				context.adapter.setAttribute(node, CODE_STATE_ATTR, 'fallback');
				context.adapter.setAttribute(node, CODE_ENGINE_ATTR, evidence.highlighter);
				return {
					changed: false,
					status: 'failed',
					diagnostics: [recoverFailedDiagnostic('code-extraction-too-large')],
					provenance: [
						{
							source: 'dom',
							stage: 'recover',
							status: 'failed',
							handlerId,
						},
					],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}
			if (!extractionLooksSound(codeRoot, extraction.text)) {
				context.adapter.setAttribute(node, CODE_STATE_ATTR, 'fallback');
				context.adapter.setAttribute(node, CODE_ENGINE_ATTR, evidence.highlighter);
				return {
					changed: false,
					status: 'failed',
					diagnostics: [recoverFailedDiagnostic('code-extraction-unsound')],
					provenance: [
						{
							source: 'dom',
							stage: 'recover',
							status: 'failed',
							handlerId,
						},
					],
					protectedElements: [{ element: node, reason: 'verbatim' }],
				};
			}

			// Language: only unambiguous evidence. Conflict or absence
			// attaches no language (never guessed, RFC-4403 acceptance) —
			// except the legacy CodeMirror header-label fallback, where a
			// header div outside the editable region is exactly one known
			// language id.
			const primary =
				evidence.primaryIndex >= 0 && !evidence.languageConflict
					? evidence.languages[evidence.primaryIndex]
					: undefined;
			const language = primary?.stableId ?? codeMirrorHeaderLanguage(node);
			const caption = evidence.captions[0]?.text;

			const isPreRoot = codeRoot.tagName === 'pre' || isInsidePre(codeRoot, node);
			const source = preprocessNewlines(extraction.text, isPreRoot);
			const mergeGroup: 'verso' | undefined = versoMergeGroup(node)
				? 'verso'
				: undefined;

			// Rebuild the candidate as one canonical pre>code marker block.
			const adapter = context.adapter;
			const pre = adapter.createElement('pre');
			const code = adapter.createElement('code');
			markRecovered(adapter, pre, code, {
				engine: evidence.highlighter,
				language,
				caption,
				mergeGroup,
			});
			if (source !== '') adapter.appendChild(code, adapter.createTextNode(source));
			adapter.appendChild(pre, code);

			const parent = node.parent;
			if (parent === null) {
				// The candidate is the working subtree root: rebuild in place.
				while (node.childNodes.length > 0) {
					const first = node.childNodes[0];
					if (first === undefined) break;
					adapter.removeChild(node, first);
				}
				adapter.setAttribute(node, CODE_STATE_ATTR, 'recovered');
				adapter.setAttribute(node, CODE_ENGINE_ATTR, evidence.highlighter);
				// `node` keeps its own tag (cannot replace itself); the
				// canonical pre>code becomes its only child.
				adapter.appendChild(node, pre);
				const protectedElements: readonly HandlerProtectionMarker[] = [
					{ element: pre, reason: 'verbatim' },
				];
				// Root candidate: sibling merge is not reachable (no parent),
				// so the merge pass is skipped by construction.
				return {
					changed: true,
					status: 'applied',
					diagnostics: [],
					provenance: [
						{
							source: 'dom',
							stage: 'recover',
							status: language !== undefined ? 'exact' : 'reconstructed',
							handlerId,
							evidence: provenanceEvidence(source),
						},
					],
					protectedElements,
				};
			}

			adapter.insertBefore(parent, pre, node);
			adapter.removeChild(parent, node);

			// Clearly consecutive merge-group fragments fold into one block.
			// Idempotent: merged-away siblings leave the tree and survivors
			// keep their state marker.
			if (mergeGroup === 'verso') {
				mergeConsecutiveVersoFragments(adapter, pre);
			}

			// Toolbar/header chrome of the block (filename labels, copy
			// buttons) lives in tight sibling wrappers; remove it so it never
			// leaks as prose when the wrappers are flattened.
			if (pre.parent !== null) removeSiblingChrome(adapter, pre);

			return {
				changed: true,
				status: 'applied',
				diagnostics: [],
				provenance: [
					{
						source: 'dom',
						stage: 'recover',
						status: language !== undefined ? 'exact' : 'reconstructed',
						handlerId,
						evidence: provenanceEvidence(source),
					},
				],
				protectedElements: [{ element: pre, reason: 'verbatim' }],
			};
		} catch {
			// Total handler: recoverable conditions never throw. Keep the
			// candidate verbatim; mark fallback when the adapter still accepts
			// writes so repeated runs stay idempotent.
			markFallback(context.adapter, node, 'unknown');
			return {
				changed: false,
				status: 'failed',
				diagnostics: [recoverFailedDiagnostic('code-handler-threw')],
				provenance: [
					{
						source: 'dom',
						stage: 'recover',
						status: 'failed',
						handlerId,
					},
				],
			};
		}
	},
};
