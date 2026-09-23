/**
 * RFC-4403 Story A — code evidence reader.
 *
 * Reads one code candidate element through the RFC-4201 structural
 * `DomElement` port and returns typed evidence (`CodeEvidence`) covering:
 * native `<pre>`/`<code>`, Prism, highlight.js, Pygments, Hugo Chroma,
 * Rouge, WordPress SyntaxHighlighter and Shiki/rehype-pretty-code shapes —
 * language classes and attributes (with stable alias resolution),
 * line-number containers, captions, and token-span presence.
 *
 * Story A scope guards (mirroring the math family reader):
 * - Read-only: never mutates the tree, never calls adapter write
 *   operations, never observes live collections. No DOM, host global, or
 *   concrete DOM implementation is touched.
 * - Boundary-narrow: the only inputs are the candidate `DomElement`, its
 *   descendants, and its structural `parent` chain (bounded) — wrappers
 *   and gutters frequently live outside the matched element. Output
 *   carries code-block evidence only: never page prose beyond header/
 *   caption labels, never Markdown, never a Profile.
 * - Evidence-only language: when no language signal is observable the
 *   reader reports `languages: []` — it never guesses a language, and
 *   conflicting signals are reported via `languageConflict` rather than
 *   silently resolved.
 * - Fail-closed: non-element input and pathologically large subtrees
 *   return structured errors; user-shaped input never throws.
 * - Runtime public API: nothing here is re-exported by `src/node.ts` (the public entry) /
 *   the public entries (`src/node.ts` / `src/browser.ts`); the reader stays engine-internal until Story C
 *   flips the family.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import type {
	CodeCaptionEvidence,
	CodeCaptionSource,
	CodeEvidence,
	CodeEvidenceErrorCode,
	CodeEvidenceResult,
	CodeHighlighter,
	CodeLanguageEvidence,
	CodeLanguageSource,
	CodeLineNumbersEvidence,
	CodeLineNumbersKind,
} from './evidence-contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/**
 * Maximum nodes visited while reading one candidate. Guards against
 * pathologically large code blocks; exceeding it fails closed with
 * `'too-large'`.
 */
export const MAX_CODE_EVIDENCE_NODES = 20000;

/** Maximum retained length for a caption/header label. */
export const MAX_CODE_CAPTION_LENGTH = 200;

/** Maximum accepted length for a language token. */
const MAX_LANGUAGE_TOKEN_LENGTH = 32;

// ---------------------------------------------------------------------------
// Stable alias table (evidence resolution, never guessing)
// ---------------------------------------------------------------------------

/**
 * Alias → stable id. Every explicit value passes through this table;
 * unknown-but-explicit values keep their sanitized lowercased raw form.
 * Whether this table lives in the handler or the Profile is RFC-4403's
 * open question; Story A freezes it here.
 */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
	js: 'javascript',
	jsx: 'jsx',
	mjs: 'javascript',
	ts: 'typescript',
	tsx: 'tsx',
	py: 'python',
	python3: 'python',
	rb: 'ruby',
	cs: 'csharp',
	'c#': 'csharp',
	'c++': 'cpp',
	'c++11': 'cpp',
	'c++17': 'cpp',
	'c++20': 'cpp',
	'c++26': 'cpp',
	objc: 'objective-c',
	'objective-c': 'objective-c',
	sh: 'bash',
	zsh: 'bash',
	ksh: 'bash',
	shell: 'bash',
	shellscript: 'bash',
	yml: 'yaml',
	md: 'markdown',
	pandoc: 'markdown',
	hs: 'haskell',
	clj: 'clojure',
	el: 'lisp',
	elisp: 'lisp',
	'common-lisp': 'lisp',
	scheme: 'scheme',
	kt: 'kotlin',
	'kotlin-script': 'kotlin',
	golang: 'go',
	rs: 'rust',
	dartlang: 'dart',
	ps1: 'powershell',
	posh: 'powershell',
	hcl: 'terraform',
	groq: 'graphql',
	gql: 'graphql',
	docker: 'dockerfile',
	text: 'plaintext',
	txt: 'plaintext',
	plain: 'plaintext',
	none: 'plaintext',
};

/** All ids reachable from the alias table (for bare-class screening). */
const KNOWN_LANGUAGE_IDS: ReadonlySet<string> = new Set([
	...new Set([...Object.values(LANGUAGE_ALIASES), ...Object.keys(LANGUAGE_ALIASES)]),
	...[
		'abap', 'actionscript', 'ada', 'agda', 'antlr4', 'applescript',
		'arduino', 'armasm', 'asciidoc', 'adoc', 'aspnet', 'assembly',
		'batch', 'cmake', 'cobol', 'coffeescript', 'crystal', 'css',
		'dart', 'diff', 'django', 'dockerfile', 'dotnet', 'elixir',
		'elm', 'erlang', 'fortran', 'fsharp', 'gdscript', 'gitignore',
		'glsl', 'gradle', 'graphql', 'groovy', 'haskell', 'haxe', 'hlsl',
		'html', 'http', 'idris', 'java', 'javascript', 'json', 'jsonc',
		'jsonp', 'julia', 'kotlin', 'latex', 'lean', 'lean4', 'lisp',
		'livescript', 'lua', 'makefile', 'markdown', 'markup', 'masm',
		'mathml', 'matlab', 'mongodb', 'mysql', 'nasm', 'nginx', 'nim',
		'nix', 'objective-c', 'ocaml', 'pascal', 'perl', 'php', 'plaintext',
		'postgresql', 'powershell', 'prolog', 'puppet', 'python', 'r',
		'regex', 'ruby', 'rust', 'scala', 'scss', 'solidity', 'sparql',
		'sql', 'ssml', 'svg', 'swift', 'tcl', 'terraform', 'tex', 'toml',
		'typescript', 'unrealscript', 'verilog', 'vhdl', 'wasm',
		'webassembly', 'xml', 'yaml', 'zig', 'go', 'cpp', 'csharp', 'bash',
		'clojure', 'scheme', 'jsx', 'tsx',
	],
]);

/** Bare-class plaintext synonyms: layout words, never language evidence. */
const PLAINTEXT_SYNONYMS: ReadonlySet<string> = new Set([
	'text',
	'txt',
	'plain',
	'none',
	'plaintext',
]);

/**
 * Resolve one raw token to a stable id: alias table first, then a
 * sanitized lowercase passthrough. Returns `undefined` when the token
 * contains no usable language characters — such signals are dropped
 * (absence, not guessing).
 */
function resolveStableId(raw: string): string | undefined {
	const value = raw.trim().toLowerCase();
	if (value === '' || value.length > MAX_LANGUAGE_TOKEN_LENGTH) return undefined;
	if (LANGUAGE_ALIASES[value] !== undefined) return LANGUAGE_ALIASES[value];
	if (KNOWN_LANGUAGE_IDS.has(value)) return value;
	const sanitized = value.replace(/[^a-z0-9+#-]/g, '');
	return sanitized !== '' ? sanitized : undefined;
}

/** Whether a raw token is an accepted class-derived language value.
 * Class-derived signals are screened against the known vocabulary (alias
 * keys + stable ids) so layout classes like `highlight-wrap`,
 * `CodeBlock-code`, `text-code` or the generic Medium `r` can never
 * masquerade as languages. Explicit data attributes keep the sanitized
 * passthrough. */
function isKnownClassLanguage(raw: string): boolean {
	const value = raw.trim().toLowerCase();
	// Single-letter tokens are ambiguous layout noise (Medium `r`); only
	// `c` is an accepted class-derived language.
	if (value.length === 1 && value !== 'c') return false;
	// Plaintext synonyms are ubiquitous layout/tooling words (`text`,
	// `plain`, … e.g. Verso hover-tooltip `span.text`); they never carry
	// language semantics as bare classes.
	if (PLAINTEXT_SYNONYMS.has(value)) return false;
	return LANGUAGE_ALIASES[value] !== undefined || KNOWN_LANGUAGE_IDS.has(value);
}

/** Trust ranking for language sources; higher wins. Ties keep document order. */
const LANGUAGE_SOURCE_PRIORITY: Readonly<Record<CodeLanguageSource, number>> = {
	'data-attribute': 100,
	'lang-attribute': 95,
	'class-prefix': 90,
	'source-class': 85,
	'highlight-class': 80,
	'source-code-class': 75,
	'syntaxhighlighter-class': 70,
	'bare-class': 60,
	'header-label': 50,
};

// ---------------------------------------------------------------------------
// Small structural helpers (pure, budget-guarded)
// ---------------------------------------------------------------------------

function isElementNode(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

/** Structural type guard for the RFC-4201 element port; no casts needed. */
function isDomElementValue(value: unknown): value is DomElement {
	if (typeof value !== 'object' || value === null) return false;
	return (value as { readonly nodeKind?: unknown }).nodeKind === 'element';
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

function hasClass(element: DomElement, token: string): boolean {
	return classTokens(element).includes(token);
}

function hasClassContaining(element: DomElement, fragment: string): boolean {
	return classTokens(element).some((token) => token.includes(fragment));
}

interface WalkState {
	budget: { visited: number };
	exceeded: boolean;
}

/** Depth-first element walk over a subtree, guarded by the visit budget. */
function walkElements(root: DomElement, state: WalkState, visit: (el: DomElement) => void): void {
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		state.budget.visited += 1;
		if (state.budget.visited > MAX_CODE_EVIDENCE_NODES) {
			state.exceeded = true;
			return;
		}
		visit(current);
		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) stack.push(child);
		}
	}
}

/** Ancestors of the candidate inside the working subtree (bounded depth). */
function ancestorChain(element: DomElement, maxDepth: number): DomElement[] {
	const chain: DomElement[] = [];
	let current = element.parent;
	while (current !== null && chain.length < maxDepth) {
		chain.push(current);
		current = current.parent;
	}
	return chain;
}

// ---------------------------------------------------------------------------
// Highlighter attribution
// ---------------------------------------------------------------------------

const PYGMENTS_TOKEN_RE = /^[a-z]{1,3}$/;
const HLJS_TOKEN_RE = /^hljs-[a-z][a-z0-9-]*$/;

function detectHighlighter(
	element: DomElement,
	ancestors: readonly DomElement[],
	state: WalkState,
): CodeHighlighter {
	let sawPrismToken = false;
	let sawPygmentsToken = false;
	let sawHljsToken = false;
	let sawHljsMarker = false;
	let sawShikiLine = false;
	let sawShikiDataLanguage = false;
	let sawChromaMarker = false;
	walkElements(element, state, (el) => {
		if (hasClass(el, 'chroma') || hasClass(el, 'lntable') || hasClass(el, 'lnt')) {
			sawChromaMarker = true;
		}
		if (el.tagName === 'code' || el.tagName === 'pre') {
			if (attr(el, 'data-language') !== undefined) sawShikiDataLanguage = true;
		}
		if (el.tagName !== 'span') {
			for (const token of classTokens(el)) {
				if (token === 'hljs') sawHljsMarker = true;
			}
			return;
		}
		if (attr(el, 'data-line') !== undefined) sawShikiLine = true;
		for (const token of classTokens(el)) {
			if (token === 'token') sawPrismToken = true;
			if (token === 'hljs') sawHljsMarker = true;
			if (HLJS_TOKEN_RE.test(token) && !token.startsWith('hljs-ln')) sawHljsToken = true;
			if (PYGMENTS_TOKEN_RE.test(token)) sawPygmentsToken = true;
		}
	});

	for (const node of [element, ...ancestors]) {
		if (hasClass(node, 'chroma')) return 'chroma';
		if (hasClass(node, 'highlighter-rouge')) return 'rouge';
		if (hasClass(node, 'syntaxhighlighter')) return 'syntaxhighlighter';
		for (const token of classTokens(node)) {
			if (token === 'hljs' || token.startsWith('hljs-')) return 'highlight-js';
		}
	}
	if (sawChromaMarker) return 'chroma';
	if (sawHljsMarker || sawHljsToken) return 'highlight-js';
	if (sawShikiLine || sawShikiDataLanguage) return 'shiki';
	if (sawPrismToken) return 'prism';
	if (sawHljsToken) return 'highlight-js';
	if (sawPygmentsToken) {
		// Short single-letter token classes are shared by the
		// Pygments/Chroma/Rouge family; attribute to Pygments when no
		// Chroma/Rouge marker was present.
		return 'pygments';
	}
	if (element.tagName === 'pre' || element.tagName === 'code') return 'native';
	if (hasClass(element, 'highlight') || hasClass(element, 'codehilite')) return 'pygments';
	return 'unknown';
}

// ---------------------------------------------------------------------------
// Language evidence collection
// ---------------------------------------------------------------------------

interface PendingLanguage {
	readonly value: string;
	readonly stableId: string;
	readonly source: CodeLanguageSource;
	readonly highlighter: CodeHighlighter;
	readonly order: number;
}

// Class-prefix conventions: language-, lang-, syntax-, brush-.
const CLASS_PREFIX_RE = /^(?:language|lang|syntax|brush)-([a-z0-9+#-]+)$/i;
// Secondary class conventions: X-code, X-snippet, snippet__X, highlight-X.
const CLASS_HIGHLIGHT_RE =
	/^(?:([a-z0-9+#-]+)-code|([a-z0-9+#-]+)-snippet|code-snippet__([a-z0-9+#-]+)|highlight-([a-z0-9+#-]+))$/i;
// Pygments/GitHub generated wrapper class (`source-X`). GitHub's own
// `highlight-source-X` wrapper is deliberately excluded: it wraps blob
// tables and plain pre blocks whose goldens carry no language.
const SOURCE_CLASS_RE = /^source-([a-z0-9+#-]+)$/i;

/**
 * Extract language signals from one element's attributes and classes.
 * `order` is a monotonically increasing document-order counter.
 */
function languageSignalsFrom(
	element: DomElement,
	highlighter: CodeHighlighter,
	isRougeContext: boolean,
	order: () => number,
): PendingLanguage[] {
	const out: PendingLanguage[] = [];
	const push = (value: string | undefined, source: CodeLanguageSource): void => {
		if (value === undefined) return;
		const trimmed = value.trim();
		if (trimmed === '' || trimmed.length > MAX_LANGUAGE_TOKEN_LENGTH) return;
		const stableId = resolveStableId(trimmed);
		if (stableId === undefined) return;
		if (out.some((existing) => existing.value.toLowerCase() === trimmed.toLowerCase())) return;
		out.push({ value: trimmed, stableId, source, highlighter, order: order() });
	};

	// Explicit data attributes are the strongest evidence.
	push(attr(element, 'data-lang'), 'data-attribute');
	push(attr(element, 'data-language'), 'data-attribute');
	push(attr(element, 'language'), 'data-attribute');

	// The HTML `lang` attribute is BCP47 human language in general; accept
	// it only in the Rouge convention where the wrapper itself carries the
	// code language — never from arbitrary ancestors (`<html lang="en">`).
	if (isRougeContext && hasClass(element, 'highlighter-rouge')) {
		push(attr(element, 'lang'), 'lang-attribute');
	}

	const tokens = classTokens(element);
	for (const token of tokens) {
		const prefixMatch = token.match(CLASS_PREFIX_RE);
		if (prefixMatch && isKnownClassLanguage(prefixMatch[1] ?? '')) {
			push(prefixMatch[1], 'class-prefix');
		}
		const highlightMatch = token.match(CLASS_HIGHLIGHT_RE);
		if (highlightMatch) {
			const captured =
				highlightMatch[1] ?? highlightMatch[2] ?? highlightMatch[3] ?? highlightMatch[4] ?? '';
			if (isKnownClassLanguage(captured)) push(captured, 'highlight-class');
		}
		const sourceMatch = token.match(SOURCE_CLASS_RE);
		if (sourceMatch && isKnownClassLanguage(sourceMatch[1] ?? '')) {
			push(sourceMatch[1], 'source-class');
		}
		// Pandoc: `class="sourceCode python"` — the language rides as a
		// sibling token of `sourceCode`.
		if (token === 'sourceCode') {
			for (const other of tokens) {
				if (other !== 'sourceCode' && isKnownClassLanguage(other)) {
					push(other, 'source-code-class');
			}
			}
		}
	}

	// WordPress SyntaxHighlighter: the language is the one non-marker class.
	if (hasClass(element, 'syntaxhighlighter')) {
		for (const token of tokens) {
			if (token !== 'syntaxhighlighter' && token !== 'nogutter') {
				if (KNOWN_LANGUAGE_IDS.has(token.toLowerCase())) push(token, 'syntaxhighlighter-class');
			}
		}
	}

	// Bare known-language class (e.g. `.codeblock.bash`). Screened against
	// the known-language table so layout classes can never masquerade.
	for (const token of tokens) {
		const lower = token.toLowerCase();
		if (isKnownClassLanguage(lower)) push(lower, 'bare-class');
	}

	return out;
}

// ---------------------------------------------------------------------------
// Line-number container detection
// ---------------------------------------------------------------------------

function firstNumberIn(text: string): number | undefined {
	const match = text.match(/\d+/);
	if (match === null) return undefined;
	const parsed = Number.parseInt(match[0] ?? '', 10);
	return Number.isNaN(parsed) ? undefined : parsed;
}

function lineNumberKindFor(element: DomElement, isRougeContext: boolean): CodeLineNumbersKind | undefined {
	const tag = element.tagName;
	for (const token of classTokens(element)) {
		switch (token) {
			case 'lntable':
			case 'lntd':
				return 'chroma-lntable';
			case 'lnt':
				return 'chroma-lnt';
			case 'lineno':
				if (tag === 'pre') {
					return isRougeContext ? 'rouge-gutter' : 'pygments-lineno-pre';
				}
				return 'pygments-lineno-span';
			case 'rouge-gutter':
			case 'gl':
				return 'rouge-gutter';
			case 'rouge-code':
			case 'rouge-table':
				return undefined;
			case 'hljs-ln-numbers':
			case 'hljs-ln-line':
				return 'hljs-ln-numbers';
			case 'line-numbers':
				return 'prism-line-numbers';
			case 'react-syntax-highlighter-line-number':
				return 'react-syntax-highlighter-line-number';
			case 'gutter':
				return 'generic-gutter';
			default:
				break;
		}
		if (token.startsWith('line-number') || token.startsWith('line-num')) {
			return 'hljs-ln-numbers';
		}
	}
	if (attr(element, 'data-line') !== undefined) return 'data-line';
	if (tag === 'figcaption') return undefined;
	// Two-child row whose first child is all digits: flex gutter (Chroma
	// inline line numbers, flex-row layouts).
	if (tag === 'div' || tag === 'span') {
		const kids = element.childNodes.filter(isElementNode);
		if (kids.length === 2) {
			const gutterText = (kids[0] ?? undefined)?.textContent.trim() ?? '';
			if (/^\d+$/.test(gutterText)) return 'flex-gutter';
		}
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// Caption / header label detection
// ---------------------------------------------------------------------------

const HEADER_CLASS_FRAGMENTS = ['header', 'toolbar', 'title-bar', 'titlebar', 'caption'] as const;

function clampCaption(text: string): string {
	const trimmed = text.trim();
	return trimmed.length > MAX_CODE_CAPTION_LENGTH
		? trimmed.slice(0, MAX_CODE_CAPTION_LENGTH)
		: trimmed;
}

/** Structural containment via the `parent` chain; bounded depth. */
function containsIn(ancestor: DomElement, node: DomElement): boolean {
	let current: DomElement | null = node;
	let depth = 0;
	while (current !== null && depth < 128) {
		if (current === ancestor) return true;
		current = current.parent;
		depth += 1;
	}
	return false;
}

function isHeaderLabelElement(element: DomElement): boolean {
	if (element.tagName !== 'div' && element.tagName !== 'span') return false;
	if (!HEADER_CLASS_FRAGMENTS.some((fragment) => hasClassContaining(element, fragment))) return false;
	// Header labels are short and chrome-free.
	if (element.childNodes.some((child) => isElementNode(child) &&
		['pre', 'code', 'img', 'svg', 'table', 'ul', 'ol', 'p'].includes(child.tagName))) {
		return false;
	}
	const words = element.textContent.trim().split(/\s+/).filter((word) => word !== '');
	return words.length > 0 && words.length <= 5;
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

function failure(code: CodeEvidenceErrorCode, message: string): CodeEvidenceResult {
	return { ok: false, error: Object.freeze({ code, message }) };
}

function isCodeCandidateElement(element: DomElement, state: WalkState): boolean {
	const tag = element.tagName;
	if (tag === 'pre' || tag === 'code') return true;
	if (
		hasClass(element, 'highlight') ||
		hasClass(element, 'chroma') ||
		hasClass(element, 'codehilite') ||
		hasClass(element, 'syntaxhighlighter') ||
		hasClass(element, 'highlighter-rouge') ||
		hasClass(element, 'code-block') ||
		hasClass(element, 'wp-block-code') ||
		hasClass(element, 'wp-block-syntaxhighlighter-code') ||
		hasClass(element, 'hl')
	) {
		return true;
	}
	if (attr(element, 'data-lang') !== undefined || attr(element, 'data-language') !== undefined) {
		return true;
	}
	// Otherwise: a wrapper counts only when it contains a pre/code.
	let containsCode = false;
	walkElements(element, state, (el) => {
		if (!containsCode && (el.tagName === 'pre' || el.tagName === 'code')) containsCode = true;
	});
	return containsCode;
}

/**
 * Read typed code evidence from one candidate element.
 *
 * Total and read-only: never throws, never mutates. Non-element input and
 * oversized subtrees fail closed with structured errors. An element that is
 * not code-shaped yields `isCodeBlock: false` with empty evidence, not an
 * error. No language evidence means exactly that — absence is reported,
 * never papered over with a guess.
 */
export function readCodeEvidence(input: unknown): CodeEvidenceResult {
	if (!isDomElementValue(input)) {
		return failure('not-an-element', 'code evidence reader expects a structural DomElement');
	}
	const element = input;
	const state: WalkState = { budget: { visited: 0 }, exceeded: false };

	if (!isCodeCandidateElement(element, state) || state.exceeded) {
		if (state.exceeded) {
			return failure(
				'too-large',
				`code candidate subtree exceeds ${MAX_CODE_EVIDENCE_NODES} visited nodes`,
			);
		}
		const empty: CodeEvidence = Object.freeze({
			isCodeBlock: false,
			highlighter: 'unknown',
			languages: Object.freeze([]),
			primaryIndex: -1,
			languageConflict: false,
			lineNumbers: Object.freeze([]),
			captions: Object.freeze([]),
			tokenSpanPresent: false,
		});
		return { ok: true, value: empty };
	}

	const ancestors = ancestorChain(element, 8);
	const isRougeContext =
		hasClass(element, 'highlighter-rouge') || ancestors.some((a) => hasClass(a, 'highlighter-rouge'));
	const highlighter = detectHighlighter(element, ancestors, state);

	// --- Language evidence: candidate, descendants, then ancestors -------
	let orderCounter = 0;
	const nextOrder = (): number => {
		orderCounter += 1;
		return orderCounter;
	};
	const pending: PendingLanguage[] = [];
	const collect = (el: DomElement, order: number): void => {
		for (const signal of languageSignalsFrom(el, highlighter, isRougeContext, () => order)) {
			pending.push(signal);
		}
	};

	collect(element, nextOrder());
	walkElements(element, state, (el) => {
		if (el !== element) collect(el, nextOrder());
	});
	// Ancestors carry the language when the candidate is an inner pre/code.
	for (const ancestor of ancestors) {
		collect(ancestor, nextOrder());
	}

	// --- Line-number containers, captions, token spans -------------------
	const lineNumberKinds = new Set<CodeLineNumbersKind>();
	const lineNumbers: CodeLineNumbersEvidence[] = [];
	const captions: CodeCaptionEvidence[] = [];
	let tokenSpanPresent = false;

	const recordLineNumbers = (el: DomElement): void => {
		const kind = lineNumberKindFor(el, isRougeContext);
		if (kind === undefined || lineNumberKinds.has(kind)) return;
		let firstLineNumber: number | undefined;
		if (kind === 'chroma-lntable') {
			// First gutter cell of the table carries the first number.
			walkElements(el, state, (cell) => {
				if (firstLineNumber === undefined && hasClass(cell, 'lnt')) {
					firstLineNumber = firstNumberIn(cell.textContent);
				}
			});
		} else {
			firstLineNumber = firstNumberIn(el.textContent);
		}
		lineNumberKinds.add(kind);
		lineNumbers.push(
			Object.freeze({
				kind,
				...(firstLineNumber !== undefined ? { firstLineNumber } : {}),
			}),
		);
	};

	const recordCaptions = (el: DomElement): void => {
		// Attribute-borne captions.
		const attrCaptions: readonly (readonly [string | undefined, CodeCaptionSource])[] = [
			[attr(el, 'data-title'), 'data-title'],
			[attr(el, 'data-caption'), 'data-caption'],
			[attr(el, 'data-filename'), 'data-filename'],
		];
		for (const [value, source] of attrCaptions) {
			if (value === undefined || value.trim() === '') continue;
			const text = clampCaption(value);
			if (text !== '' && !captions.some((c) => c.text === text)) {
				captions.push(Object.freeze({ text, source }));
			}
		}
		// figcaption caption inside a figure-wrapped block.
		if (el.tagName === 'figcaption') {
			const text = clampCaption(el.textContent);
			if (text !== '' && !captions.some((c) => c.text === text)) {
				captions.push(Object.freeze({ text, source: 'figcaption' }));
			}
		}
		// Visible header label near the block: caption evidence when it is
		// not a bare known-language word (those become language evidence).
		if (isHeaderLabelElement(el) && !containsIn(el, element)) {
			const text = clampCaption(el.textContent);
			if (text !== '' && !captions.some((c) => c.text === text)) {
				const asLanguage = resolveStableId(text);
				const isPureLanguage = asLanguage !== undefined && KNOWN_LANGUAGE_IDS.has(text.toLowerCase());
				if (!isPureLanguage) {
					captions.push(Object.freeze({ text, source: 'header-label' }));
				} else {
					pending.push({
						value: text,
						stableId: asLanguage,
						source: 'header-label',
						highlighter,
						order: nextOrder(),
					});
				}
			}
		}
	};

	// Candidate and its subtree first (document order), then ancestors and
	// their header-label children (wrapper chrome lives outside the pre).
	walkElements(element, state, (el) => {
		recordLineNumbers(el);
		recordCaptions(el);
		if (!tokenSpanPresent && el.tagName === 'span') {
			for (const token of classTokens(el)) {
				if (token === 'token' || HLJS_TOKEN_RE.test(token) || PYGMENTS_TOKEN_RE.test(token)) {
					tokenSpanPresent = true;
					break;
				}
			}
		}
	});
	for (const ancestor of ancestors) {
		recordLineNumbers(ancestor);
		recordCaptions(ancestor);
		for (const child of ancestor.childNodes) {
			if (isElementNode(child)) recordCaptions(child);
		}
		if (isHeaderLabelElement(ancestor)) recordCaptions(ancestor);
	}

	if (state.exceeded) {
		return failure(
			'too-large',
			`code candidate subtree exceeds ${MAX_CODE_EVIDENCE_NODES} visited nodes`,
		);
	}

	// --- Language resolution (priority + document order) ------------------
	const seenValues = new Set<string>();
	const unique = pending.filter((signal) => {
		const key = `${signal.source}|${signal.value.toLowerCase()}`;
		if (seenValues.has(key)) return false;
		seenValues.add(key);
		return true;
	});
	const ordered = unique
		.map((signal, index) => ({ signal, index }))
		.sort((a, b) => {
			const diff =
				LANGUAGE_SOURCE_PRIORITY[b.signal.source] - LANGUAGE_SOURCE_PRIORITY[a.signal.source];
			return diff !== 0 ? diff : a.signal.order - b.signal.order;
		})
		.map((entry) => entry.signal);

	// Merge raw spellings sharing a stable id into one evidence record with
	// alias provenance (first record keeps its source/highlighter).
	const languages: CodeLanguageEvidence[] = [];
	const byStableId = new Map<string, CodeLanguageEvidence>();
	for (const signal of ordered) {
		const existing = byStableId.get(signal.stableId);
		if (existing === undefined) {
			const record: CodeLanguageEvidence = Object.freeze({
				value: signal.value,
				aliases: Object.freeze([signal.value]),
				stableId: signal.stableId,
				source: signal.source,
				highlighter: signal.highlighter,
			});
			byStableId.set(signal.stableId, record);
			languages.push(record);
			continue;
		}
		if (!existing.aliases.includes(signal.value)) {
			byStableId.set(signal.stableId, {
				...existing,
				aliases: Object.freeze([...existing.aliases, signal.value]),
			});
		}
	}
	// Re-freeze merged records.
	for (let i = 0; i < languages.length; i += 1) {
		const record = byStableId.get(languages[i]?.stableId ?? '');
		if (record !== undefined) languages[i] = Object.freeze(record);
	}

	const primaryIndex = languages.length > 0 ? 0 : -1;
	// Conflict: the top-priority source family yields more than one
	// distinct stable id. Reported, never resolved by guessing.
	let languageConflict = false;
	if (primaryIndex >= 0) {
		const topSource = languages[0]?.source;
		const topPriority = topSource !== undefined ? LANGUAGE_SOURCE_PRIORITY[topSource] : 0;
		const topStableIds = new Set(
			ordered
				.filter((signal) => LANGUAGE_SOURCE_PRIORITY[signal.source] === topPriority)
				.map((signal) => signal.stableId),
		);
		languageConflict = topStableIds.size > 1;
	}

	const value: CodeEvidence = Object.freeze({
		isCodeBlock: true,
		highlighter,
		languages: Object.freeze(languages),
		primaryIndex,
		languageConflict,
		lineNumbers: Object.freeze(lineNumbers),
		captions: Object.freeze(captions),
		tokenSpanPresent,
	});
	return { ok: true, value };
}

/**
 * Resolve a visible label (e.g. a CodeMirror header whose whole text is
 * the language name) to a stable id. Only accepts labels that are exactly
 * one known language id — never a guess, never a substring.
 */
export function knownLanguageFromLabel(text: string): string | undefined {
	const value = text.trim().toLowerCase();
	if (value === '' || value.length > MAX_LANGUAGE_TOKEN_LENGTH) return undefined;
	if (PLAINTEXT_SYNONYMS.has(value)) return undefined;
	const stableId = resolveStableId(value);
	return stableId !== undefined && KNOWN_LANGUAGE_IDS.has(value) ? stableId : undefined;
}

/**
 * Cheap presence check mirroring the legacy code-block selector, but
 * expressed structurally. Read-only; used by callers to decide whether to
 * run the full reader on an element.
 */
export function looksLikeCodeElement(input: unknown): boolean {
	if (!isDomElementValue(input)) return false;
	const element = input;
	const tag = element.tagName;
	if (tag === 'pre' || tag === 'code') return true;
	if (attr(element, 'data-lang') !== undefined || attr(element, 'data-language') !== undefined) {
		return true;
	}
	for (const token of classTokens(element)) {
		if (
			token === 'highlight' ||
			token === 'chroma' ||
			token === 'codehilite' ||
			token === 'syntaxhighlighter' ||
			token === 'highlighter-rouge' ||
			token === 'code-block' ||
			token === 'wp-block-code' ||
			token === 'wp-block-syntaxhighlighter-code' ||
			CLASS_PREFIX_RE.test(token)
		) {
			return true;
		}
	}
	return false;
}
