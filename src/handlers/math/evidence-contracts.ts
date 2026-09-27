/**
 * RFC-6201 canonical math evidence contracts.
 *
 * Pure types and closed vocabularies for the math evidence reader
 * (`evidence-reader.ts`). The reader turns one structural `DomElement`
 * candidate (RFC-4201 ABI port) into typed, engine-attributed evidence
 * about the formula it carries — without touching the DOM, without an
 * exporter, and without leaking page content beyond the candidate subtree.
 *
 * Module constraints (mirroring `handlers/contracts.ts`):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic.
 * - Every value the reader emits is plain, deep-freezable data.
 */

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of evidence sources for a math representation.
 * - `'exact'`: the payload is the page's own verbatim source (TeX
 *   annotation, TeX script, `data-latex`, `data-mathml`, native MathML,
 *   assistive MathML, image `alt`).
 * - `'reconstructed'`: the payload was rebuilt from a render tree (MathJax
 *   CHTML `mjx-*` → MathML, MathJax SVG labels, image src URL decoding).
 * - `'failed'`: a math-shaped element exists but no semantic payload could
 *   be recovered (unrendered `mjx-lazy`, empty SVG render).
 */
export type MathSourceKind = 'exact' | 'reconstructed' | 'failed';

/**
 * Closed set of representation kinds the reader can report. One candidate
 * element may yield several (a rendered KaTeX span carries both a hidden
 * MathML copy and a TeX annotation).
 */
export type MathRepresentationKind =
	| 'native-mathml'
	| 'katex-mathml'
	| 'katex-annotation'
	| 'mathjax-assistive-mathml'
	| 'mathjax-tex-script'
	| 'mathjax-chtml-mathml'
	| 'mathjax-svg'
	| 'data-mathml'
	| 'data-latex'
	| 'image-alt-latex'
	| 'image-src-latex';

/** Closed set of payload formats. `'none'` marks presence-only evidence. */
export type MathPayloadFormat = 'mathml' | 'latex' | 'none';

/** Closed set of display modes. `'unknown'` when no signal was observable. */
export type MathDisplay = 'inline' | 'block' | 'unknown';

/**
 * Closed set of rendering engines the reader attributes evidence to.
 * `'mathml'` covers native/MathML-first outputs (including Temml and
 * MediaWiki fallbacks); `'image'` covers image-based formulas.
 */
export type MathEngine = 'katex' | 'mathjax-v2' | 'mathjax-v3' | 'mathml' | 'image' | 'unknown';

/** Why a representation was flagged as hidden. Closed set. */
export type MathHiddenReason = 'style-display-none' | 'aria-hidden' | 'a11y-container';

// ---------------------------------------------------------------------------
// Representation
// ---------------------------------------------------------------------------

/**
 * One recoverable representation of a formula inside a candidate element.
 *
 * - `role` distinguishes semantic payloads (TeX/MathML) from purely visual
 *   render copies; downstream dedupe keeps at most one semantic
 *   representation and drops visual duplicates.
 * - `hidden`/`hiddenReason` record that the payload is visually hidden
 *   (CSS `display:none`, `aria-hidden`, or an engine a11y container such as
 *   `.katex-mathml` / `mjx-assistive-mml`). Hidden evidence is never
 *   dropped by the reader — the whole point of reading it at the recover
 *   stage is that hidden-removal steps would otherwise destroy it.
 * - `groupKey` is the dedupe key shared by duplicate representations of the
 *   same formula (normalized TeX, normalized MathML text, or a synthetic
 *   same-candidate key when formats differ).
 */
export interface MathRepresentation {
	readonly kind: MathRepresentationKind;
	readonly sourceKind: MathSourceKind;
	readonly format: MathPayloadFormat;
	/** Payload string; `''` when `format` is `'none'`. Never page prose. */
	readonly payload: string;
	readonly display: MathDisplay;
	readonly role: 'semantic' | 'visual';
	readonly hidden: boolean;
	readonly hiddenReason?: MathHiddenReason;
	/** `alttext`-style attribute value carried by the math element, if any. */
	readonly altText?: string;
	readonly groupKey: string;
}

// ---------------------------------------------------------------------------
// Evidence result
// ---------------------------------------------------------------------------

/**
 * Typed evidence for one candidate element. `representations` lists every
 * recoverable representation in priority order (highest priority first);
 * `primaryIndex` points at the winner. When the candidate is math-shaped
 * but nothing semantic could be recovered, `representations` is empty and
 * `sourceKind` is `'failed'` — the failed-math-recovery record the
 * recover handler turns into an image fallback.
 */
export interface MathEvidence {
	readonly representations: readonly MathRepresentation[];
	/** Index into `representations`; `-1` when none were recovered. */
	readonly primaryIndex: number;
	readonly display: MathDisplay;
	readonly engine: MathEngine;
	/** Source kind of the primary representation; `'failed'` when none. */
	readonly sourceKind: MathSourceKind;
	/**
	 * Group keys that occur on more than one representation (duplicate
	 * representations of the same formula, ready for recover-stage dedupe).
	 */
	readonly duplicateGroupKeys: readonly string[];
}

/** Closed set of reader error codes. Fail-closed: bad input never throws. */
export type MathEvidenceErrorCode = 'not-an-element' | 'too-large';

/** Structured reader error. */
export interface MathEvidenceError {
	readonly code: MathEvidenceErrorCode;
	readonly message: string;
}

/** Discriminated reader result; check `ok` before reading `value`/`error`. */
export type MathEvidenceResult =
	| { readonly ok: true; readonly value: MathEvidence }
	| { readonly ok: false; readonly error: MathEvidenceError };
