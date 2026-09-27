/**
 * RFC-6201 — canonical callout evidence contracts.
 *
 * Pure types and closed vocabularies for the callout evidence reader
 * (`evidence-reader.ts`). The reader turns one structural `DomElement`
 * subtree (RFC-4201 ABI port) into typed evidence about a callout-shaped
 * element (GitHub markdown alert, Bootstrap alert, Obsidian callout,
 * Hugo/Docsy admonition, callout aside) without mutating the tree.
 *
 * Module constraints (mirroring `handlers/contracts.ts` and the
 * math/code/media/footnotes evidence contracts):
 * - Pure data + closed schemas only. No host globals, no concrete DOM
 *   classes, no exporter access, no runtime logic.
 * - Visual class names are recorded as *evidence* only — never as final
 *   semantics. The only semantic surface the family produces is the
 *   closed `kind` vocabulary below; nothing class-shaped may enter a
 *   Profile marker.
 */

import type { DomElement } from '../contracts';

// ---------------------------------------------------------------------------
// Closed vocabularies
// ---------------------------------------------------------------------------

/**
 * Closed set of callout kinds the family may emit. Unknown page types
 * degrade to `'note'` with a structured diagnostic (never silently, never
 * as a free-form string).
 *
 * The set covers the union of GitHub markdown alerts (`note`, `tip`,
 * `important`, `warning`, `caution`), Bootstrap alert semantics
 * (`info`, `warning`, `danger`, `success`), Hugo/Docsy admonition types and
 * the Obsidian callout vocabulary including its documented aliases
 * (`summary`/`tldr`, `hint`, `check`/`done`, `help`/`faq`,
 * `attention`, `fail`/`missing`, `error`, `cite`, …). Aliases stay
 * verbatim: the Obsidian exporter must round-trip `> [!faq]` exactly.
 */
export const CALLOUT_KINDS: readonly string[] = [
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
	'cite',
];

/** Fast membership set derived from {@link CALLOUT_KINDS} (module-private). */
export const CALLOUT_KIND_SET: ReadonlySet<string> = new Set(CALLOUT_KINDS);

/**
 * Closed set of callout sources the reader recognizes.
 * - `'github-alert'`: `div.markdown-alert` (GitHub markdown alerts).
 * - `'bootstrap-alert'`: `.alert` with an `alert-*` modifier class.
 * - `'obsidian'`: Obsidian publish `.callout` (fold-state handling).
 * - `'admonition'`: Hugo/Docsy `.admonition` blocks.
 * - `'aside'`: `aside.callout-*` callout asides.
 */
export type CalloutSource =
	| 'github-alert'
	| 'bootstrap-alert'
	| 'obsidian'
	| 'admonition'
	| 'aside';

/**
 * Closed set of title provenance kinds.
 * - `'element'`: an explicit title element (`.alert-heading`,
 *   `.admonition-title`, `.callout-title`).
 * - `'data-attr'`: an explicit `data-callout-title` attribute.
 * - `'default'`: the derived default title (capitalized kind).
 *
 * Priority order is `element` → `data-attr` → `default`; the Obsidian
 * title element wins over `data-callout-title` (canonical priority).
 */
export type CalloutTitleSource = 'element' | 'data-attr' | 'default';

/**
 * Closed set of reader rejection reasons for callout-shaped but non-candidate
 * elements.
 * - `'already-standardized'`: the element already carries the standardized
 *   `data-callout` shape (a previous conversion or native Obsidian output).
 * - `'no-callout-evidence'`: no callout vocabulary on the element.
 * - `'too-large'`: the subtree exceeded the reader node budget.
 */
export type CalloutRejectReason = 'already-standardized' | 'no-callout-evidence' | 'too-large';

// ---------------------------------------------------------------------------
// Evidence results
// ---------------------------------------------------------------------------

/**
 * One accepted callout candidate.
 *
 * - `element` is the callout-shaped element itself.
 * - `rawType` is the page-derived type string verbatim (trimmed, bounded);
 *   `kind` is the closed-set semantic after degradation. `kindDegraded`
 *   marks an unknown `rawType` that degraded to `'note'`.
 * - `title`/`titleSource` follow the explicit-title priority
 *   (`element` → `data-attr` → capitalized default).
 * - `titleElement` is the element to detach before content transfer;
 *   `contentElement` is the content root (`undefined` = the element itself).
 * - `fold` is `undefined` for non-foldable callouts, `'collapsed'` /
 *   `'open'` for Obsidian collapsible ones.
 */
export interface CalloutEvidence {
	readonly element: DomElement;
	readonly source: CalloutSource;
	readonly rawType: string;
	readonly kind: string;
	readonly kindDegraded: boolean;
	readonly title: string;
	readonly titleSource: CalloutTitleSource;
	readonly titleElement: DomElement | undefined;
	readonly contentElement: DomElement | undefined;
	readonly fold: 'collapsed' | 'open' | undefined;
}

/** A callout-shaped element rejected as a non-candidate, with a reason. */
export interface RejectedCalloutCandidate {
	readonly element: DomElement;
	readonly reason: CalloutRejectReason;
}

/** Result of one read-only classification of a single element. */
export interface CalloutEvidenceScan {
	readonly candidate: CalloutEvidence | undefined;
	readonly rejected: readonly RejectedCalloutCandidate[];
}

/** Closed set of reader error codes. Fail-closed: bad input never throws. */
export type CalloutEvidenceErrorCode = 'not-an-element' | 'too-large';

/** Structured reader error. */
export interface CalloutEvidenceError {
	readonly code: CalloutEvidenceErrorCode;
	readonly message: string;
}

/** Fail-closed reader result. */
export type CalloutEvidenceResult =
	| { readonly ok: true; readonly value: CalloutEvidenceScan }
	| { readonly ok: false; readonly error: CalloutEvidenceError };
