/**
 * RFC-6201 — canonical code evidence contracts.
 *
 * Pure types and closed vocabularies for the code evidence reader
 * (`evidence-reader.ts`). The reader turns one structural `DomElement`
 * candidate (RFC-4201 ABI port) into typed, engine-attributed evidence
 * about the code block it carries — without touching the DOM, without an
 * exporter, and without leaking page content beyond the candidate subtree
 * plus its structural ancestors.
 *
 * Module constraints (mirroring `handlers/contracts.ts` and the math
 * family):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic.
 * - Every value the reader emits is plain, deep-freezable data.
 * - Language evidence is evidence-only: when no language signal is
 *   observable, the reader reports absence (`languages: []`) — it never
 *   guesses a language (canonical evidence-only acceptance).
 */

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of highlighting engines the reader attributes evidence to.
 * - `'native'`: plain `<pre>`/`<code>` with no third-party highlighter
 *   markup (only a language class may still be present).
 * - `'prism'`: Prism token spans (`class="token …"`, `language-*`).
 * - `'highlight-js'`: highlight.js (`hljs`, `language-*`, `hljs-ln-*`).
 * - `'pygments'`: Pygments output (`.highlight`, `<span class="lineno">`,
 *   short token classes, `highlight-source-*`).
 * - `'chroma'`: Hugo Chroma (`.chroma`, `.lntable`, `.lnt`, `.cl`).
 * - `'rouge'`: Jekyll Rouge (`highlighter-rouge`, `.rouge-gutter`).
 * - `'syntaxhighlighter'`: WordPress SyntaxHighlighter Evolved.
 * - `'shiki'`: Shiki / rehype-pretty-code (`[data-line]`, `data-language`).
 * - `'unknown'`: code-shaped but not attributable to any engine.
 */
export type CodeHighlighter =
	| 'native'
	| 'prism'
	| 'highlight-js'
	| 'pygments'
	| 'chroma'
	| 'rouge'
	| 'syntaxhighlighter'
	| 'shiki'
	| 'unknown';

/**
 * Closed set of sources a language value may come from. Ordered by trust:
 * explicit attributes beat class conventions; class conventions beat bare
 * token heuristics. `'header-label'` (a visible label near the block) is
 * reported as evidence but ranks last — the recover handler decides how
 * to use it.
 */
export type CodeLanguageSource =
	| 'data-attribute'
	| 'lang-attribute'
	| 'class-prefix'
	| 'highlight-class'
	| 'source-class'
	| 'source-code-class'
	| 'syntaxhighlighter-class'
	| 'bare-class'
	| 'header-label';

/**
 * Closed set of line-number container shapes the reader recognizes.
 * Line numbers are presentation noise; the container kind tells the
 * recover handler how to strip them without corrupting code text.
 */
export type CodeLineNumbersKind =
	| 'chroma-lntable'
	| 'chroma-lnt'
	| 'chroma-flex'
	| 'pygments-lineno-span'
	| 'pygments-lineno-pre'
	| 'rouge-gutter'
	| 'hljs-ln-numbers'
	| 'prism-line-numbers'
	| 'react-syntax-highlighter-line-number'
	| 'data-line'
	| 'line-class'
	| 'flex-gutter'
	| 'generic-gutter';

/** Closed set of caption sources. */
export type CodeCaptionSource =
	| 'data-title'
	| 'data-caption'
	| 'data-filename'
	| 'figcaption'
	| 'header-label';

// ---------------------------------------------------------------------------
// Evidence records
// ---------------------------------------------------------------------------

/**
 * One observed language signal.
 *
 * - `value` is the raw, unnormalized token/attribute value as it appeared.
 * - `aliases` lists every distinct raw spelling observed for the same
 *   candidate (e.g. both `js` and `javascript`).
 * - `stableId` is the canonical stable identifier resolved through the
 *   reader's alias table; unknown-but-explicit values keep their sanitized
 *   lowercased raw form — resolution never invents a language.
 * - `source`/`highlighter` record where and by which engine family the
 *   signal was found.
 */
export interface CodeLanguageEvidence {
	readonly value: string;
	readonly aliases: readonly string[];
	readonly stableId: string;
	readonly source: CodeLanguageSource;
	readonly highlighter: CodeHighlighter;
}

/** One recognized line-number container inside (or being) the candidate. */
export interface CodeLineNumbersEvidence {
	readonly kind: CodeLineNumbersKind;
	/**
	 * First numeric gutter value observed, when parseable. Real source line
	 * numbering (e.g. Pygments `lineno` starting at 10) is metadata worth
	 * preserving; `undefined` when no numeric value was observable.
	 */
	readonly firstLineNumber?: number;
}

/** One observed caption/title signal. */
export interface CodeCaptionEvidence {
	readonly text: string;
	readonly source: CodeCaptionSource;
}

/**
 * Typed evidence for one candidate element.
 *
 * - `languages` lists every language signal found, in priority order
 *   (highest trust first); `primaryIndex` points at the winner.
 * - `languageConflict` is set when the top-priority signals disagree on a
 *   stable id. Conflicting evidence is reported, never resolved by guessing.
 * - `tokenSpanPresent` records that visual token spans (Prism `token`,
 *   `hljs-*`, Pygments/Chroma short classes) exist inside the candidate;
 *   the recover handler removes them without concatenating duplicates.
 */
export interface CodeEvidence {
	readonly isCodeBlock: boolean;
	readonly highlighter: CodeHighlighter;
	readonly languages: readonly CodeLanguageEvidence[];
	/** Index into `languages`; `-1` when no language evidence exists. */
	readonly primaryIndex: number;
	readonly languageConflict: boolean;
	readonly lineNumbers: readonly CodeLineNumbersEvidence[];
	readonly captions: readonly CodeCaptionEvidence[];
	readonly tokenSpanPresent: boolean;
}

/** Closed set of reader error codes. Fail-closed: bad input never throws. */
export type CodeEvidenceErrorCode = 'not-an-element' | 'too-large';

/** Structured reader error. */
export interface CodeEvidenceError {
	readonly code: CodeEvidenceErrorCode;
	readonly message: string;
}

/** Discriminated reader result; check `ok` before reading `value`/`error`. */
export type CodeEvidenceResult =
	| { readonly ok: true; readonly value: CodeEvidence }
	| { readonly ok: false; readonly error: CodeEvidenceError };
