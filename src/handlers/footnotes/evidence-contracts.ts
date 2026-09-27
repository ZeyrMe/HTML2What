/**
 * RFC-6201 — footnote reference evidence contracts.
 *
 * Pure types and closed vocabularies for the footnote reference reader
 * (`evidence-reader.ts`). The reader turns one structural `DomElement`
 * subtree (RFC-4201 ABI port) into typed evidence about the footnote
 * references it contains — anchor, sup, inline and sidenote ref markers —
 * without mutating the tree, without moving or linking definitions, and
 * without any exporter or Profile surface.
 *
 * Module constraints (mirroring `handlers/contracts.ts` and the math/code
 * evidence contracts):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic.
 * - Every value the reader emits is plain, deep-freezable data except the
 *   `element` back-references into the read-only candidate subtree.
 */

import type { DomElement } from '../contracts';

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of footnote reference shapes the reader recognizes.
 * - `'anchor'`: a plain `<a>` marker (optionally wrapped in prose).
 * - `'sup'`: a superscript marker element, usually wrapping an anchor.
 * - `'inline'`: an inline `<span>` marker (LessWrong footnotes, Substack
 *   anchors, arXiv note marks).
 * - `'sidenote'`: Tufte/Org-Mode-style sidenote markers and their
 *   containers (`label.footref`, `span.footnote-container`).
 */
export type FootnoteReferenceKind = 'anchor' | 'sup' | 'inline' | 'sidenote';

/**
 * Closed set of structural evidence sources behind a candidacy decision.
 * Visual classes are recorded as evidence only — never as semantics.
 * - `'href'`: a same-document `href` fragment (on the element or a child
 *   anchor) matching the footnote fragment vocabulary.
 * - `'id'`: the element's own `id` matches a known footnote-ref id pattern.
 * - `'data-attr'`: a known data attribute (`data-footnote-id`,
 *   `data-xml-rid`, `data-type="noteref"`, `label[for]`).
 * - `'role'`: `role="doc-noteref"` / `role="doc-biblioref"`.
 * - `'class'`: a known footnote-ref class token.
 */
export type FootnoteEvidenceSource = 'href' | 'id' | 'data-attr' | 'role' | 'class';

/**
 * Closed set of rejection reasons for footnote-shaped but non-candidate
 * elements. Keeping rejections (not just dropping them) is what lets Story
 * A "明确区分候选与非候选".
 * - `'equation-like-fragment'`: the href fragment names an equation,
 *   theorem, figure, section, table or appendix target, not a footnote.
 * - `'opaque-fragment'`: a same-document numeric-labeled anchor whose
 *   fragment carries no footnote vocabulary at all.
 * - `'backlink'`: a definition-side backlink (`role="doc-backlink"`,
 *   `a.footnum`, or a backlink-shaped fragment such as `#fnref:1`,
 *   `#cite_ref-…`, `#_ftnref…`) — evidence the definition reader and
 *   recover handler use to link definitions, never a reference itself.
 * - `'no-structural-evidence'`: numeric content (bare `<sup>1</sup>`, plain
 *   digit text) with no id/href/role/data/class evidence — ordinary numbers
 *   and lone numeric sups must not be reported as references.
 */
export type FootnoteRejectReason =
	| 'equation-like-fragment'
	| 'opaque-fragment'
	| 'backlink'
	| 'no-structural-evidence';

// ---------------------------------------------------------------------------
// Evidence results
// ---------------------------------------------------------------------------

/**
 * One accepted footnote reference candidate.
 *
 * - `element` is the outermost recognized marker inside the read subtree
 *   (nested anchors inside a recognized `sup`/`span` wrapper are merged
 *   into the wrapper candidate).
 * - `candidateId` is the best-effort definition linkage key derived from
 *   data attributes, href fragment, or normalized own id — `''` when no
 *   linkage key is derivable (the recover handler may synthesize one).
 * - `label` is the trimmed visible marker text; `marker` is the bracketed
 *   digit sequence extracted from it, when one exists.
 * - `order` is a deterministic document-order index over accepted
 *   candidates (1-based), stable across repeated reads of the same
 *   subtree.
 */
export interface FootnoteReferenceEvidence {
	readonly element: DomElement;
	readonly kind: FootnoteReferenceKind;
	readonly candidateId: string;
	readonly label: string;
	readonly marker: string | undefined;
	readonly order: number;
	readonly evidence: readonly FootnoteEvidenceSource[];
}

/** A footnote-shaped element rejected as a non-candidate, with a reason. */
export interface RejectedFootnoteCandidate {
	readonly element: DomElement;
	readonly kind: FootnoteReferenceKind;
	readonly label: string;
	readonly reason: FootnoteRejectReason;
}

/** Result of one read-only scan of a subtree. */
export interface FootnoteReferenceScan {
	readonly references: readonly FootnoteReferenceEvidence[];
	readonly rejected: readonly RejectedFootnoteCandidate[];
}

/** Closed set of reader error codes. Fail-closed: bad input never throws. */
export type FootnoteReferenceErrorCode = 'not-an-element' | 'too-large';

/** Structured reader error. */
export interface FootnoteReferenceError {
	readonly code: FootnoteReferenceErrorCode;
	readonly message: string;
}

/** Discriminated reader result; check `ok` before reading `value`/`error`. */
export type FootnoteReferenceScanResult =
	| { readonly ok: true; readonly value: FootnoteReferenceScan }
	| { readonly ok: false; readonly error: FootnoteReferenceError };
