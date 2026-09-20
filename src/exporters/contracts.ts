/**
 * RFC-2301 Story A — Exporter port contracts.
 *
 * Pure types and pure factories for the export boundary. An exporter sees
 * only already-normalized content and explicit export options: it must never
 * reach back into the page `Document`, page URL, find/filter stages, source
 * adapters, or site rules. Those dependencies stay behind the adapter that
 * calls into the port.
 *
 * Module constraints:
 * - DOM-free: no imports at all (no Document/URL/rules/stages/find/filter/
 *   source dependencies), no host globals, no concrete linkedom/JSDOM
 *   classes. It can be imported in any environment without a DOM.
 * - P2 transition input is `NormalizedHtml` — a branded HTML string that only
 *   this module can mint. P3/P5 will migrate the input to `DocumentProfile`.
 * - No global or module-level mutable state; every factory returns freshly
 *   frozen objects, so concurrent export calls cannot share or leak state.
 */

declare const normalizedHtmlBrand: unique symbol;

/**
 * HTML that has already crossed the normalization boundary (P2 transition
 * input). The brand can only be attached via `createNormalizedHtml`, so plain
 * strings — let alone `Document` or `Element` values — cannot sneak in.
 */
export type NormalizedHtml = string & { readonly [normalizedHtmlBrand]: true };

/**
 * Brand `html` as normalized input for an exporter. Pure: the primitive
 * string is returned as-is (not wrapped, not frozen), only its compile-time
 * type changes.
 */
export function createNormalizedHtml(html: string): NormalizedHtml {
	return html as NormalizedHtml;
}

/** Markdown flavors an exporter may emit. P2 ships only the legacy flavor. */
export type ExportFlavor = 'legacy-markdown';

/**
 * Expression-policy options for one export call. This describes *how* to
 * render, never *what* content to pick: page-matching rules must not travel
 * through here.
 */
export interface ExportOptions {
	/** Output flavor. Defaults to `'legacy-markdown'`. */
	readonly flavor?: ExportFlavor;
	/** Prepend YAML frontmatter from computed metadata. Defaults to `false`. */
	readonly includeFrontmatter?: boolean;
}

/** Default option values. Frozen; never mutate or derive state from it. */
export const DEFAULT_EXPORT_OPTIONS: Readonly<ExportOptions> = Object.freeze({
	flavor: 'legacy-markdown',
	includeFrontmatter: false
});

/**
 * One exporter diagnostic: a stable machine-readable code plus the number of
 * occurrences (e.g. unknown elements that took the defined fallback).
 */
export interface ExporterDiagnostic {
	readonly code: string;
	readonly count: number;
}

/** The outcome of one export call. Frozen by `createExporterResult`. */
export interface ExporterResult {
	/** Rendered output in the format named by `mediaType`. */
	readonly output: string;
	/** Media type of `output`, e.g. `'text/markdown'`. */
	readonly mediaType: string;
	/** Frozen, possibly empty diagnostic list. */
	readonly diagnostics: readonly ExporterDiagnostic[];
}

/** Input accepted by `createExporterResult`; `diagnostics` may be omitted. */
export interface ExporterResultInput {
	readonly output: string;
	readonly mediaType: string;
	readonly diagnostics?: readonly ExporterDiagnostic[];
}

/**
 * The exporter port. Implementations receive normalized input plus options
 * only — no `Document`, URL, rules, or find/filter results — and return a
 * frozen `ExporterResult`.
 */
export interface Exporter<I, O> {
	export(input: I, options?: ExportOptions): O;
}

/**
 * Create a frozen `ExporterResult`. Diagnostics default to an empty frozen
 * array; provided diagnostics are copied entry by entry, then frozen, so the
 * caller's arrays and objects are never aliased or mutated.
 */
export function createExporterResult(result: ExporterResultInput): ExporterResult {
	const diagnostics: readonly ExporterDiagnostic[] = result.diagnostics
		? result.diagnostics.map(diagnostic => Object.freeze({ ...diagnostic }))
		: [];
	return Object.freeze({
		output: result.output,
		mediaType: result.mediaType,
		diagnostics: Object.freeze(diagnostics)
	});
}
