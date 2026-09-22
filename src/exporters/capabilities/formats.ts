/**
 * RFC-5201 Story B — capability-matrix format closed set.
 *
 * The capability matrix describes six built-in exporter *format families*:
 * the legacy Markdown exporter plus the five formats RFC-5202/5204 will
 * register (CommonMark, GFM, Obsidian, HTML, plain text). The exporter
 * registry's `ExportFormat` closed set (`../contracts`) currently contains
 * only `markdown`, because the other renderers do not exist yet — a matrix
 * must still cover them today, so the capability module keeps its own
 * forward-looking closed set.
 *
 * Reuse, not reinvention: every registered `ExportFormat` is necessarily a
 * `CapabilityFormat` (pinned by a compile-time subset check below), so the
 * two sets can never drift apart on the registered side; since the
 * RFC-5202/5203/5204 Story C wiring registered all six families, the two
 * sets are identical, and the subset check keeps any future drift
 * detectable. `markdown` is the legacy Markdown exporter's registered
 * format id and is labelled "legacy" in matrix documentation.
 *
 * Module constraints (mirrors `types.ts`): DOM-free, filesystem-free,
 * host-global-free; only a type-only import from `../contracts`.
 */

import type { ExportFormat } from "../contracts";

/**
 * Closed set of format ids the capability matrix makes claims about.
 * `'markdown'` is the legacy Markdown exporter (RFC-5101/2302); the other
 * five are the RFC-5202/5204 built-in exporters.
 */
export type CapabilityFormat =
	"markdown" | "commonmark" | "gfm" | "obsidian" | "html" | "plain";

/**
 * Compile-time pin: every registered `ExportFormat` must be a member of the
 * capability format set. If `../contracts` gains a format that the matrix
 * does not cover, this file stops compiling.
 */
const ExportFormatsAreCapabilityFormats: [ExportFormat] extends [
	CapabilityFormat,
]
	? true
	: never = true;
void ExportFormatsAreCapabilityFormats;

/** Stable enumeration of {@link CapabilityFormat} values (fixed order). */
export const CAPABILITY_FORMATS: readonly CapabilityFormat[] = Object.freeze([
	"markdown",
	"commonmark",
	"gfm",
	"obsidian",
	"html",
	"plain",
]);

/** Runtime guard for the closed capability format set (fail-closed). */
export function isCapabilityFormat(value: unknown): value is CapabilityFormat {
	if (typeof value !== "string") return false;
	for (const format of CAPABILITY_FORMATS) {
		if (format === value) return true;
	}
	return false;
}
