/**
 * RFC-5201 Story B — capability-matrix format closed set.
 *
 * RFC-6201 Story D-6: the capability matrix describes exactly the five
 * built-in exporter *format families* of the hard-fork `ExportFormat`
 * closed set (`../contracts`): CommonMark, GFM, Obsidian, HTML and plain
 * text. The legacy `markdown` format was removed with the legacy Markdown
 * exporter (RFC-6101 Story C); it is no longer a capability format and
 * fails closed at the runtime guard below.
 *
 * Reuse, not reinvention: the capability set and the registered
 * `ExportFormat` set are pinned together by a compile-time identity check
 * below, so the two closed sets can never drift apart.
 *
 * Module constraints (mirrors `types.ts`): DOM-free, filesystem-free,
 * host-global-free; only a type-only import from `../contracts`.
 */

import type { ExportFormat } from "../contracts";

/**
 * Closed set of format ids the capability matrix makes claims about; the
 * five hard-fork built-in exporters (RFC-6201 Story D-6).
 */
export type CapabilityFormat =
	"commonmark" | "gfm" | "obsidian" | "html" | "plain";

/**
 * Compile-time pin: the capability format set is exactly the registered
 * `ExportFormat` closed set. If either set gains or loses a format relative
 * to the other, this file stops compiling.
 */
const CapabilityFormatsMatchExportFormats: [
	Exclude<ExportFormat, CapabilityFormat>,
] extends [never]
	? [Exclude<CapabilityFormat, ExportFormat>] extends [never]
		? true
		: never
	: never = true;
void CapabilityFormatsMatchExportFormats;

/** Stable enumeration of {@link CapabilityFormat} values (fixed order). */
export const CAPABILITY_FORMATS: readonly CapabilityFormat[] = Object.freeze([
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
