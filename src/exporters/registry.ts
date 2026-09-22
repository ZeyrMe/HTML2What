/**
 * RFC-5101 Story C — built-in exporter registry.
 *
 * A static, deeply frozen table mapping each closed-set {@link ExportFormat}
 * to its registered exporter entry (declared capabilities plus — once
 * RFC-5102 lands — the executable {@link ProfileExporter}). The registry is
 * built once from a literal table at module load: there is no runtime
 * registration API, no remote or host-supplied implementations, and no
 * dynamic code loading. Adding a format means editing the literal table in
 * this file (a compile-time, reviewed change) — exactly the fail-closed
 * model RFC-5101 requires.
 *
 * Module constraints (same boundary as `./contracts`):
 * - DOM-free: runtime imports are limited to `./contracts` and the
 *   RFC-5102 exporter inside `./legacy-markdown/` (itself DOM-free and
 *   module-boundary-gated); `profile/*` stays type-only, so the
 *   module-boundary gate accepts this file unchanged.
 * - No module-level mutable state: the built-in registry is created once
 *   via `createExporterRegistry` and deeply frozen; lookups return frozen
 *   results and never mutate anything.
 * - Duplicate or unknown formats fail closed at construction time with a
 *   `RangeError`; unknown lookups return a frozen `unknown-format` result
 *   instead of guessing.
 *
 * Honest renderer status: as of RFC-5102 Story C the `markdown` entry is
 * backed by the executable `LegacyProfileMarkdownExporter` — the DOM-free
 * Profile visitor over the legacy markdown flavor. It consumes a
 * `ValidatedDocumentProfile` only; the P2 `NormalizedHtml` legacy adapter
 * is deliberately NOT wired here (it consumes a different, unvalidated
 * input contract and would let raw HTML bypass the Profile boundary).
 *
 * RFC-5202/5203/5204 Story C wiring: the built-in table now registers all
 * six built-in format families — the `markdown` format (whose
 * `formats.markdown.flavor` option routes between the legacy, CommonMark,
 * GFM and Obsidian renderers via {@link MarkdownFlavorDispatcher}) plus
 * the dedicated `commonmark`, `gfm`, `obsidian`, `html` and `plain`
 * formats with their own exporters. All renderers consume a
 * `ValidatedDocumentProfile` only.
 */

import {
	CAPABILITY_LEVELS,
	PROFILE_NODE_KINDS,
	createExportFailure,
	isExportFormat,
	isExportMediaType,
	createExporterOptions,
} from "./contracts";
import type {
	ExportFormat,
	ExportMediaType,
	ExportOutcome,
	ExporterCapabilityLevel,
	ExporterOptions,
	ProfileExporter,
} from "./contracts";
import type { ProfileNodeKind } from "../profile/nodes";
import type { ValidatedDocumentProfile } from "../profile/validation/exporter";
import { LegacyProfileMarkdownExporter } from "./legacy-markdown/profile/exporter";
import { CommonMarkProfileExporter } from "./commonmark/exporter";
import { GfmProfileExporter } from "./gfm/exporter";
import { ObsidianMarkdownProfileExporter } from "./obsidian/exporter";
import { HtmlProfileExporter } from "./html/exporter";
import { PlainTextProfileExporter } from "./plain-text/exporter";

/**
 * One kind's statically declared capability for a registered format. Unlike
 * the per-export `ExportCapabilityEntry` (which counts nodes of the kind in
 * a concrete profile), this is the format's declared rendering level — the
 * seed of the RFC-5201 capability matrix.
 */
export interface RegisteredExporterCapability {
	readonly kind: ProfileNodeKind;
	readonly level: ExporterCapabilityLevel;
}

/**
 * One registered format entry. `renderer` is `null` while the format has no
 * executable Profile renderer yet (RFC-5102 for `markdown`); it is never a
 * partial or fake implementation.
 */
export interface RegisteredExporter {
	readonly format: ExportFormat;
	readonly mediaType: ExportMediaType;
	/** Static per-kind capability declaration; may be empty until declared. */
	readonly capabilities: readonly RegisteredExporterCapability[];
	/** The executable renderer, or `null` when none exists yet. */
	readonly renderer: ProfileExporter | null;
}

/** Input accepted by {@link createExporterRegistry}; same shape as the entry. */
export interface RegisteredExporterInput extends RegisteredExporter {}

/** Frozen lookup result: a registered entry or an unknown-format miss. */
export type ExporterLookupResult =
	| { readonly status: "found"; readonly exporter: RegisteredExporter }
	| {
			readonly status: "unknown-format";
			readonly format: string;
			/** Deterministically sorted enumeration of what is actually registered. */
			readonly registeredFormats: readonly ExportFormat[];
	  };

/** The registry surface: stable enumeration plus deterministic lookup. */
export interface ExporterRegistry {
	/** Deterministically sorted (by format name), frozen format enumeration. */
	readonly formats: readonly ExportFormat[];
	/** Deterministic lookup; never throws, never guesses. */
	lookup(format: string): ExporterLookupResult;
}

function isCapabilityLevelValue(
	value: unknown,
): value is ExporterCapabilityLevel {
	if (typeof value !== "string") return false;
	for (const level of CAPABILITY_LEVELS) {
		if (level === value) return true;
	}
	return false;
}

function isProfileNodeKindValue(value: unknown): value is ProfileNodeKind {
	if (typeof value !== "string") return false;
	for (const kind of PROFILE_NODE_KINDS) {
		if (kind === value) return true;
	}
	return false;
}

function freezeCapabilities(
	capabilities: readonly RegisteredExporterCapability[],
): readonly RegisteredExporterCapability[] {
	const seen = new Set<ProfileNodeKind>();
	const frozen: RegisteredExporterCapability[] = [];
	for (const capability of capabilities) {
		if (!isProfileNodeKindValue(capability.kind)) {
			throw new RangeError(
				`exporter registry: unknown profile kind '${String(capability.kind)}'`,
			);
		}
		if (!isCapabilityLevelValue(capability.level)) {
			throw new RangeError(
				`exporter registry: unknown capability level '${String(capability.level)}' for kind '${String(capability.kind)}'`,
			);
		}
		if (seen.has(capability.kind)) {
			throw new RangeError(
				`exporter registry: duplicate capability for kind '${capability.kind}'`,
			);
		}
		seen.add(capability.kind);
		frozen.push(
			Object.freeze({ kind: capability.kind, level: capability.level }),
		);
	}
	frozen.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
	return Object.freeze(frozen);
}

/**
 * Create a frozen {@link ExporterRegistry} from a literal entry table.
 * Fail-closed validation happens here, at construction time:
 * - `format` must be a member of the closed `ExportFormat` set and unique
 *   within the table (duplicates throw instead of silently overwriting);
 * - `mediaType` must be a member of the closed `ExportMediaType` set;
 * - `renderer` must be an object with an `export` function, or `null`
 *   (no half-implementations, no host-supplied functions from input data —
 *   the table is authored code, not configuration);
 * - capabilities are closed-set validated, de-duplicated, sorted and frozen.
 *
 * The resulting registry, every entry and every nested array is deeply
 * frozen; `formats` is sorted by format name so enumeration is stable
 * regardless of table order.
 */
export function createExporterRegistry(
	entries: readonly RegisteredExporterInput[],
): ExporterRegistry {
	const byFormat = new Map<ExportFormat, RegisteredExporter>();
	for (const entry of entries) {
		if (!isExportFormat(entry.format)) {
			throw new RangeError(
				`exporter registry: unknown format '${String(entry.format)}'`,
			);
		}
		if (byFormat.has(entry.format)) {
			throw new RangeError(
				`exporter registry: duplicate format '${entry.format}'`,
			);
		}
		if (!isExportMediaType(entry.mediaType)) {
			throw new RangeError(
				`exporter registry: unsupported media type '${String(entry.mediaType)}' for format '${entry.format}'`,
			);
		}
		let renderer: ProfileExporter | null = null;
		if (entry.renderer !== null) {
			const source: ProfileExporter = entry.renderer;
			if (
				typeof source !== "object" ||
				source === null ||
				typeof source.export !== "function"
			) {
				throw new RangeError(
					`exporter registry: renderer for format '${entry.format}' must be a ProfileExporter or null`,
				);
			}
			// Copy the public port surface into a fresh frozen object: the
			// registered renderer never aliases the caller's object, so later
			// mutation of the input (e.g. reassigning/patching `export`)
			// cannot change the registered behavior, and frozen entries stay
			// structurally immutable.
			const bound = source.export.bind(source);
			renderer = Object.freeze({
				export: (
					profile: ValidatedDocumentProfile,
					format: ExportFormat,
					options?: ExporterOptions,
				) => bound(profile, format, options),
			});
		}
		byFormat.set(
			entry.format,
			Object.freeze({
				format: entry.format,
				mediaType: entry.mediaType,
				capabilities: freezeCapabilities(entry.capabilities),
				renderer,
			}),
		);
	}
	const formats: readonly ExportFormat[] = Object.freeze(
		[...byFormat.keys()].sort(),
	);
	return Object.freeze({
		formats,
		lookup(format: string): ExporterLookupResult {
			if (typeof format === "string" && isExportFormat(format)) {
				const exporter = byFormat.get(format);
				if (exporter !== undefined) {
					return Object.freeze({ status: "found", exporter });
				}
			}
			return Object.freeze({
				status: "unknown-format",
				format: String(format),
				registeredFormats: formats,
			});
		},
	});
}

/**
 * The `markdown` format's flavor dispatcher (RFC-5202/5203 Story C wiring).
 *
 * The `markdown` format keeps its P5.1 meaning — the legacy dialect — but
 * its `formats.markdown.flavor` option can now select any of the four
 * registered markdown renderers. The dispatcher canonicalizes the options
 * once, reads the flavor, and delegates to the matching exporter with the
 * dedicated format id that exporter serves. Stateless; holds no mutable
 * state so concurrent export calls cannot interfere.
 */
class MarkdownFlavorDispatcher implements ProfileExporter {
	private readonly legacy: ProfileExporter =
		new LegacyProfileMarkdownExporter();
	private readonly commonmark: ProfileExporter =
		new CommonMarkProfileExporter();
	private readonly gfm: ProfileExporter = new GfmProfileExporter();
	private readonly obsidian: ProfileExporter =
		new ObsidianMarkdownProfileExporter();

	export(
		profile: ValidatedDocumentProfile,
		format: ExportFormat,
		options?: ExporterOptions,
	): ExportOutcome {
		const canonicalOptions = createExporterOptions(options);
		const flavor =
			canonicalOptions.formats?.markdown?.flavor ?? "legacy-markdown";
		const delegate: ProfileExporter =
			flavor === "legacy-markdown"
				? this.legacy
				: flavor === "commonmark"
					? this.commonmark
					: flavor === "gfm"
						? this.gfm
						: this.obsidian;
		return delegate.export(
			profile,
			flavor === "legacy-markdown" ? "markdown" : flavor,
			canonicalOptions,
		);
	}
}

/**
 * The built-in registry (RFC-5101 Story C; widened by the RFC-5202/5203/5204
 * Story C wiring). Static and deeply frozen.
 *
 * `markdown` is registered with its media type, no per-kind capability
 * declaration yet (the RFC-5201 matrix owns that) and the executable
 * {@link MarkdownFlavorDispatcher} (legacy flavor by default). The
 * dedicated `commonmark`/`gfm`/`obsidian` formats are wired to their own
 * exporters, `html`/`plain` to the RFC-5204 exporters. None of them is
 * backed by the P2 `NormalizedHtml` legacy exporter: that exporter consumes
 * a different input contract and wiring it here would let unvalidated HTML
 * bypass the Profile boundary.
 */
export const BUILT_IN_EXPORTER_REGISTRY: ExporterRegistry =
	createExporterRegistry([
		{
			format: "markdown",
			mediaType: "text/markdown",
			capabilities: [],
			renderer: new MarkdownFlavorDispatcher(),
		},
		{
			format: "commonmark",
			mediaType: "text/markdown",
			capabilities: [],
			renderer: new CommonMarkProfileExporter(),
		},
		{
			format: "gfm",
			mediaType: "text/markdown",
			capabilities: [],
			renderer: new GfmProfileExporter(),
		},
		{
			format: "obsidian",
			mediaType: "text/markdown",
			capabilities: [],
			renderer: new ObsidianMarkdownProfileExporter(),
		},
		{
			format: "html",
			mediaType: "text/html",
			capabilities: [],
			renderer: new HtmlProfileExporter(),
		},
		{
			format: "plain",
			mediaType: "text/plain",
			capabilities: [],
			renderer: new PlainTextProfileExporter(),
		},
	]);

/**
 * Run one export through a registry. Fail-closed and total:
 * - unknown format → frozen failure outcome (`unknown-format` code);
 * - registered format without an executable renderer → frozen failure
 *   outcome (`renderer-unavailable` code) — never a guess or fake output;
 * - otherwise the registered renderer's outcome is returned as-is.
 *
 * The failure codes are stable registry-contract codes; their RFC-3301
 * catalog membership is pinned when the diagnostic-catalog boundary is
 * wired to the exporter domain (`PIPELINE_EXPORT_FAILED` already names the
 * export stage).
 */
export function runRegisteredExporter(
	registry: ExporterRegistry,
	profile: ValidatedDocumentProfile,
	format: string,
	options?: ExporterOptions,
): ExportOutcome {
	const lookup = registry.lookup(format);
	if (lookup.status === "unknown-format") {
		return createExportFailure({
			mediaType: "text/markdown",
			diagnostics: [
				{
					code: "EXPORT_UNKNOWN_FORMAT",
					path: "",
				},
			],
		});
	}
	const { exporter } = lookup;
	if (exporter.renderer === null) {
		return createExportFailure({
			mediaType: exporter.mediaType,
			diagnostics: [
				{
					code: "EXPORT_RENDERER_UNAVAILABLE",
					path: "",
				},
			],
		});
	}
	return exporter.renderer.export(profile, exporter.format, options);
}
