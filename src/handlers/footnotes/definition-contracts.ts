/**
 * RFC-6201 — footnote definition evidence contracts.
 *
 * Pure types and closed vocabularies for the footnote definition reader
 * (`definition-reader.ts`) and the footnote recover handler
 * (`recover-handler.ts`). The canonical definition scan locates footnote
 * definitions — list items inside `ol.footnotes`, external labeled blocks,
 * hidden/aria-hidden definitions and Tufte-style sidenotes — and the
 * recover handler links them to the reference markers read by the
 * reference reader, without wiring any exporter and without any legacy
 * orchestration surface.
 *
 * Module constraints (mirroring `evidence-contracts.ts`):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic.
 * - Every emitted value is plain, deep-freezable data except the `element`
 *   back-references into the read-only candidate subtree.
 */

import type { DomElement } from '../contracts';

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of footnote definition shapes the reader recognizes.
 * - `'list-item'`: one `<li>` (or analogous item) inside a recognized
 *   footnote list (`ol.footnotes`, `ol.references`, `div.footnote ol`, …).
 * - `'labeled'`: an external labeled definition — any element whose own
 *   `id` (or `data-footnote-id`) matches the footnote definition id
 *   vocabulary, regardless of where it sits in the document.
 * - `'hidden'`: a definition that is hidden (`hidden`, `aria-hidden`, or
 *   inline `display:none`/`visibility:hidden`) — it must be recovered and
 *   protected before hidden-element removal runs.
 * - `'sidenote'`: a Tufte/Org-Mode-style sidenote definition
 *   (`span.sidenote`, `div.footnote` content bodies).
 */
export type FootnoteDefinitionKind = 'list-item' | 'labeled' | 'hidden' | 'sidenote';

/**
 * Why one subtree element was recorded as a definition container root.
 * Closed set; roots are what the handler later marks as related roots.
 * - `'list'`: `ol`/`ul` footnote lists (`ol.footnotes`, `ol.references`,
 *   `ol.wp-block-footnotes`, …) and their standard wrapping sections.
 * - `'section'`: `section`/`div`/`aside` containers identified by role
 *   (`doc-endnotes`, `doc-footnotes`, `doc-bibliography`), id (`#footnotes`)
 *   or class (`footnotes-footer`, `footnote-definitions`, …).
 * - `'sidenote'`: Tufte-style sidenote containers (`span.sidenote` bodies).
 */
export type FootnoteDefinitionRootKind = 'list' | 'section' | 'sidenote';

// ---------------------------------------------------------------------------
// Evidence results
// ---------------------------------------------------------------------------

/**
 * One definition-side backlink pointing back at a reference marker
 * (`role="doc-backlink"`, `a.footnum`, `#fnref:1`-shaped fragments). The
 * backlink's display symbol must never enter body semantics, so the
 * definition scan records it for removal instead of keeping the glyph
 * text.
 */
export interface FootnoteBacklinkEvidence {
	readonly element: DomElement;
	/** Normalized key of the referenced marker, when derivable. */
	readonly refKey: string;
}

/** One accepted footnote definition candidate. */
export interface FootnoteDefinitionEvidence {
	readonly element: DomElement;
	readonly kind: FootnoteDefinitionKind;
	/** Raw linkage id (own `id` or `data-footnote-id`), `''` when none. */
	readonly rawId: string;
	/**
	 * Normalized linkage key (prefix-stripped, separator-free). Used to join
	 * definitions to reference candidates; `''` when no id is derivable.
	 */
	readonly definitionKey: string;
	/** Trimmed visible label (leading marker digits), when present. */
	readonly label: string;
	/** Deterministic document-order index over accepted definitions. */
	readonly order: number;
	/** Whether the definition (or an ancestor within the subtree) is hidden. */
	readonly hidden: boolean;
	/** Backlinks found inside this definition. */
	readonly backlinks: readonly FootnoteBacklinkEvidence[];
}

/** One recognized definition container root (future related root). */
export interface FootnoteDefinitionRootEvidence {
	readonly element: DomElement;
	readonly kind: FootnoteDefinitionRootKind;
	/** Deterministic document-order index over recognized roots. */
	readonly order: number;
}

/** Result of one read-only definition scan of a subtree. */
export interface FootnoteDefinitionScan {
	readonly definitions: readonly FootnoteDefinitionEvidence[];
	readonly roots: readonly FootnoteDefinitionRootEvidence[];
}

/** Closed set of definition reader error codes. Fail-closed: never throws. */
export type FootnoteDefinitionErrorCode = 'not-an-element' | 'too-large';

/** Structured definition reader error. */
export interface FootnoteDefinitionError {
	readonly code: FootnoteDefinitionErrorCode;
	readonly message: string;
}

/** Discriminated definition reader result; check `ok` first. */
export type FootnoteDefinitionScanResult =
	| { readonly ok: true; readonly value: FootnoteDefinitionScan }
	| { readonly ok: false; readonly error: FootnoteDefinitionError };
