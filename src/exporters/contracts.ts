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
 * - DOM-free: no runtime imports at all (no Document/URL/rules/stages/find/
 *   filter/source dependencies), no host globals, no concrete linkedom/JSDOM
 *   classes. It can be imported in any environment without a DOM.
 * - P2 transition input is `NormalizedHtml` — a branded HTML string that only
 *   this module can mint. P5 migrates the formal input to a validated
 *   `DocumentProfile` brand (see below).
 * - No global or module-level mutable state; every factory returns freshly
 *   frozen objects, so concurrent export calls cannot share or leak state.
 *
 * RFC-5101 Story A (P5) — formal profile-based contract, appended below the
 * P2 surface (which stays intact for the legacy markdown transition):
 * - The formal input is a `ValidatedDocumentProfile` brand. The brand is
 *   fully opaque to this module: its key is declared module-privately in
 *   the RFC-5101 Story B validation boundary (`profile/validation/exporter`)
 *   and no minting function or symbol is exported from here, so no caller
 *   can forge a validated profile from an unvalidated or mutable
 *   `DocumentProfile`. Minting happens inside that boundary's own module
 *   on the `validateDocumentProfile` success path; this module re-exports
 *   the type only. Plain `DocumentProfile` objects, `NormalizedHtml`
 *   strings and DOM `Document` values are not assignable to the brand, so
 *   an invalid profile fails at the boundary instead of being
 *   guess-repaired by a renderer.
 * - The added imports are type-only references to the DOM-free profile data
 *   model (`profile/nodes`, `profile/behaviors/types`) and the Story B
 *   validation boundary (`profile/validation/exporter`, for the brand type
 *   only); the module-boundary gate rejects any runtime reference to them,
 *   so this module stays runtime-import-free and DOM-free. Closed sets that
 *   come from those modules are mirrored as literal tables here and pinned
 *   to the imported types by compile-time identity checks, so factory
 *   validation stays fail-closed for JS/untrusted values.
 * - Formats, media types, options and outcome shapes are closed sets; every
 *   factory output is deeply frozen with a closed field set.
 * - The factories in this module process typed internal results: they
 *   enforce closed sets and shape invariants at runtime, but full
 *   validation of untrusted configuration and diagnostics (option schema,
 *   RFC-3301 catalog code membership, JSON Pointer syntax) is owned by the
 *   RFC-5101 Story B validator boundary.
 */

import type { ProfileNodeKind } from "../profile/nodes";
import type { BehaviorFallbackStrategy } from "../profile/behaviors/types";
import type { ValidatedDocumentProfile } from "../profile/validation/exporter";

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
export type ExportFlavor = "legacy-markdown";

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
	flavor: "legacy-markdown",
	includeFrontmatter: false,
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
export function createExporterResult(
	result: ExporterResultInput,
): ExporterResult {
	const diagnostics: readonly ExporterDiagnostic[] = result.diagnostics
		? result.diagnostics.map((diagnostic) =>
				Object.freeze({ ...diagnostic }),
			)
		: [];
	return Object.freeze({
		output: result.output,
		mediaType: result.mediaType,
		diagnostics: Object.freeze(diagnostics),
	});
}

// ---------------------------------------------------------------------------
// RFC-5101 Story A (P5) — formal profile-based exporter contract.
//
// This section is the successor boundary: a validated `DocumentProfile` brand
// in, a closed-set format and closed-set options, and a discriminated
// success/lossy/failure outcome carrying output/mediaType, catalog
// diagnostics with profile paths, and a capability summary. The P2 section
// above stays untouched for the legacy markdown transition.
// ---------------------------------------------------------------------------

/**
 * A `DocumentProfile` that has passed the RFC-3103 profile validator.
 *
 * Story B: the brand now lives in the validation boundary module
 * (`profile/validation/exporter`), which declares the brand key
 * module-privately and mints it on the `validateDocumentProfile` success
 * path. This module re-exports the type only — no brand key, no mint — so
 * the brand stays opaque exactly as in Story A: plain `DocumentProfile`
 * objects, `NormalizedHtml` strings and DOM `Document` values are not
 * assignable here, and a renderer can never be asked to guess-repair an
 * invalid profile — invalid input fails at the boundary instead.
 */
export type { ValidatedDocumentProfile };

/**
 * Closed set of registered built-in export formats. The value selects the
 * exporter (the RFC-5101 Story C registry wires this set to the static
 * built-in table); it is never code — no remote or host-supplied
 * implementations. RFC-5202/5203/5204 Story C widened the set from the
 * P5.1 `markdown`-only set to the six built-in format families the
 * RFC-5201 capability matrix covers.
 */
export type ExportFormat =
	"markdown" | "commonmark" | "gfm" | "obsidian" | "html" | "plain";

/** Stable enumeration of {@link ExportFormat} values (deterministic order). */
export const EXPORT_FORMATS: readonly ExportFormat[] = Object.freeze([
	"markdown",
	"commonmark",
	"gfm",
	"obsidian",
	"html",
	"plain",
]);

/** Runtime guard for the closed format set (fail-closed on unknown values). */
export function isExportFormat(value: unknown): value is ExportFormat {
	if (typeof value !== "string") return false;
	for (const format of EXPORT_FORMATS) {
		if (format === value) return true;
	}
	return false;
}

/**
 * Closed set of media types the P5 contract emits. The first batch of text
 * exporters is limited to string output (RFC-5101 open question); RFC-5204
 * Story C added the safe HTML fragment and plain text media types.
 */
export type ExportMediaType = "text/markdown" | "text/html" | "text/plain";

/** Stable enumeration of {@link ExportMediaType} values. */
export const EXPORT_MEDIA_TYPES: readonly ExportMediaType[] = Object.freeze([
	"text/markdown",
	"text/html",
	"text/plain",
]);

/** Runtime guard for the closed media-type set. */
export function isExportMediaType(value: unknown): value is ExportMediaType {
	if (typeof value !== "string") return false;
	for (const mediaType of EXPORT_MEDIA_TYPES) {
		if (mediaType === value) return true;
	}
	return false;
}

/**
 * What a format does when it cannot render a profile behavior exactly
 * (against the RFC-3101 behavior closed set and the RFC-3201 fallback
 * contract):
 * - `'lossy'`: apply the behavior's declared fallback and report the
 *   degradation; the result still carries output.
 * - `'fail'`: return a failure result with no output.
 */
export type ExportFailurePolicy = "lossy" | "fail";

/**
 * Generic (format-independent) export configuration. Closed set: only
 * resource URL handling, frontmatter and the failure policy may appear here
 * — page-matching or content-picking settings must not travel through the
 * export boundary.
 */
export interface CommonExportOptions {
	/**
	 * Base URL against which relative resource URLs in the profile are
	 * absolutized before rendering. Omit when the profile already carries
	 * absolute URLs (the normal, validator-checked state).
	 */
	readonly baseUrl?: string;
	/** Prepend YAML frontmatter from profile metadata claims. Default `false`. */
	readonly includeFrontmatter?: boolean;
	/** Policy for behaviors the format cannot render exactly. Default `'lossy'`. */
	readonly failurePolicy?: ExportFailurePolicy;
}

/**
 * Closed set of markdown dialects selectable for the `markdown` format.
 * P5.1 froze the legacy renderer as the only dialect; RFC-5202/5203 Story C
 * widened the set with the CommonMark, GFM and Obsidian flavors so the
 * `markdown` format can route between the four registered markdown
 * renderers (the dedicated `commonmark`/`gfm`/`obsidian` formats always
 * render their own dialect regardless of this option).
 */
export type MarkdownFlavor =
	"legacy-markdown" | "commonmark" | "gfm" | "obsidian";

/** Dialect options for the `markdown` format. Closed set. */
export interface MarkdownFormatOptions {
	/** Markdown dialect to render. Default `'legacy-markdown'`. */
	readonly flavor?: MarkdownFlavor;
}

/** Per-format options, keyed by closed-set format name. */
export interface ExportFormatOptions {
	readonly markdown?: MarkdownFormatOptions;
	readonly plain?: PlainFormatOptions;
	readonly html?: HtmlFormatOptions;
}

/** Options for the `plain` format. Closed set. */
export interface PlainFormatOptions {
	/** Append reference-style link URLs after link text. Default `false`. */
	readonly includeLinkUrls?: boolean;
}

/**
 * Closed set of HTML output shapes. `fragment` (default) emits the bare
 * restricted body content; `document` wraps it in a full
 * `<!DOCTYPE html><html><head></head><body>...</body></html>` skeleton.
 */
export type HtmlExportMode = "fragment" | "document";

/** Stable enumeration of {@link HtmlExportMode} values. */
export const HTML_EXPORT_MODES: readonly HtmlExportMode[] = Object.freeze([
	"fragment",
	"document",
]);

/** Runtime guard for the closed HTML mode set (fail-closed). */
export function isHtmlExportMode(value: unknown): value is HtmlExportMode {
	if (typeof value !== "string") return false;
	for (const mode of HTML_EXPORT_MODES) {
		if (mode === value) return true;
	}
	return false;
}

/** Options for the `html` format. Closed set. */
export interface HtmlFormatOptions {
	/** Output shape. Default `'fragment'`. */
	readonly mode?: HtmlExportMode;
	/**
	 * Emit whitelisted metadata claims (`title`/`author`/`description`) into
	 * the document `<head>`. Only meaningful in `document` mode; requesting
	 * it in `fragment` mode yields an `html/metadata-requires-document-mode`
	 * diagnostic. Default `false`.
	 */
	readonly includeMetadata?: boolean;
}

/** One complete export-call configuration: generic fields + namespaces. */
export interface ExporterOptions {
	readonly common?: CommonExportOptions;
	readonly formats?: ExportFormatOptions;
}

/** Frozen defaults for {@link CommonExportOptions}. */
export const DEFAULT_COMMON_EXPORT_OPTIONS: Readonly<CommonExportOptions> =
	Object.freeze({
		includeFrontmatter: false,
		failurePolicy: "lossy",
	});

/** Frozen defaults for {@link MarkdownFormatOptions}. */
export const DEFAULT_MARKDOWN_FORMAT_OPTIONS: Readonly<MarkdownFormatOptions> =
	Object.freeze({
		flavor: "legacy-markdown",
	});

/** Frozen defaults for {@link PlainFormatOptions}. */
export const DEFAULT_PLAIN_FORMAT_OPTIONS: Readonly<PlainFormatOptions> =
	Object.freeze({
		includeLinkUrls: false,
	});

/** Frozen defaults for {@link HtmlFormatOptions}. */
export const DEFAULT_HTML_FORMAT_OPTIONS: Readonly<HtmlFormatOptions> =
	Object.freeze({
		mode: "fragment",
		includeMetadata: false,
	});

/** Frozen defaults for one complete {@link ExporterOptions}. */
export const DEFAULT_EXPORTER_OPTIONS: Readonly<ExporterOptions> =
	Object.freeze({
		common: DEFAULT_COMMON_EXPORT_OPTIONS,
		formats: Object.freeze({
			markdown: DEFAULT_MARKDOWN_FORMAT_OPTIONS,
			plain: DEFAULT_PLAIN_FORMAT_OPTIONS,
			html: DEFAULT_HTML_FORMAT_OPTIONS,
		}),
	});

/**
 * Normalize one export configuration into its frozen canonical form:
 * defaults are applied to every omitted field, provided values are copied
 * (never aliased), and the whole tree is deeply frozen. The field set is
 * closed by the option types; the factory treats the input as a typed
 * internal result, not untrusted data. Unknown-field rejection and full
 * schema validation of untrusted options belong to the RFC-5101 Story B
 * validator.
 */
export function createExporterOptions(
	options?: ExporterOptions,
): ExporterOptions {
	const common = options?.common;
	const markdown = options?.formats?.markdown;
	const plain = options?.formats?.plain;
	const html = options?.formats?.html;
	return Object.freeze({
		common: Object.freeze({
			...(common?.baseUrl !== undefined
				? { baseUrl: common.baseUrl }
				: {}),
			includeFrontmatter:
				common?.includeFrontmatter ??
				DEFAULT_COMMON_EXPORT_OPTIONS.includeFrontmatter ??
				false,
			failurePolicy:
				common?.failurePolicy ??
				DEFAULT_COMMON_EXPORT_OPTIONS.failurePolicy ??
				"lossy",
		}),
		formats: Object.freeze({
			markdown: Object.freeze({
				flavor:
					markdown?.flavor ??
					DEFAULT_MARKDOWN_FORMAT_OPTIONS.flavor ??
					"legacy-markdown",
			}),
			plain: Object.freeze({
				includeLinkUrls: plain?.includeLinkUrls ?? false,
			}),
			html: Object.freeze({
				mode: html?.mode ?? DEFAULT_HTML_FORMAT_OPTIONS.mode ?? "fragment",
				includeMetadata:
					html?.includeMetadata ??
					DEFAULT_HTML_FORMAT_OPTIONS.includeMetadata ??
					false,
			}),
		}),
	});
}

/**
 * One P5 exporter diagnostic (RFC-5101): a stable machine-readable code from
 * the RFC-3301 diagnostic catalog plus the profile path (JSON pointer) of
 * the affected node or field; `""` marks a document-level issue.
 * Severity/recoverability come from the catalog definition, never from the
 * exporter, so they are not duplicated here.
 *
 * Validation boundary: the factories in this module treat diagnostics as
 * typed internal results and only enforce shape invariants (non-empty
 * `code`, string `path`). Full validation of untrusted diagnostics —
 * RFC-3301 catalog code membership and JSON Pointer syntax — is owned by
 * the RFC-5101 Story B validator.
 */
export interface ExportDiagnostic {
	/** Stable code from the RFC-3301 diagnostic catalog. */
	readonly code: string;
	/** JSON pointer into the source profile, e.g. `"/content/children/0"`; `""` for document level. */
	readonly path: string;
}

/**
 * How well one format renders one profile kind (RFC-5201 matrix levels):
 * `exact` (native rendering), `approximate` (declared fallback applied) or
 * `unsupported` (behavior cannot be represented by the format).
 */
export type ExporterCapabilityLevel = "exact" | "approximate" | "unsupported";

// --- Closed-set runtime guards for profile-derived literals ---------------
//
// The module-boundary gate keeps this module's `profile/*` dependencies
// type-only, so the factories below cannot call the guards that live in
// `profile/nodes` or `profile/behaviors/types`. Instead each closed set is
// mirrored as a literal table here and pinned to the imported type by a
// bidirectional compile-time identity check: if the source closed set gains
// or loses a member and the mirror is not updated, this file stops
// compiling. The guards themselves are fail-closed for JS/untrusted values.

/** `true` exactly when `Mirror` and `Closed` are the identical union. */
type ClosedSetIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;

/** Runtime mirror of the RFC-3101 `ProfileNodeKind` closed set (exported for
 * the RFC-5101 Story C registry's closed-set validation). */
export const PROFILE_NODE_KINDS = Object.freeze([
	"text",
	"document",
	"unknownBlock",
	"unknownInline",
	"heading",
	"paragraph",
	"blockquote",
	"list",
	"listItem",
	"codeBlock",
	"mathBlock",
	"table",
	"figure",
	"callout",
	"thematicBreak",
	"emphasis",
	"strong",
	"delete",
	"codeInline",
	"mathInline",
	"link",
	"image",
	"break",
	"footnoteRef",
] as const);

/** Fails to compile unless {@link PROFILE_NODE_KINDS} matches the type exactly. */
const PROFILE_NODE_KINDS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof PROFILE_NODE_KINDS)[number],
	ProfileNodeKind
> = true;
void PROFILE_NODE_KINDS_MATCH_CLOSED_SET;

/** Runtime mirror of the RFC-3201 `BehaviorFallbackStrategy` closed set. */
const BEHAVIOR_FALLBACK_STRATEGIES = Object.freeze([
	"plain-text",
	"html-passthrough",
	"omit",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const BEHAVIOR_FALLBACK_STRATEGIES_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof BEHAVIOR_FALLBACK_STRATEGIES)[number],
	BehaviorFallbackStrategy
> = true;
void BEHAVIOR_FALLBACK_STRATEGIES_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link ExporterCapabilityLevel} closed set
 * (exported for the RFC-5101 Story C registry's closed-set validation). */
export const CAPABILITY_LEVELS = Object.freeze([
	"exact",
	"approximate",
	"unsupported",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const CAPABILITY_LEVELS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof CAPABILITY_LEVELS)[number],
	ExporterCapabilityLevel
> = true;
void CAPABILITY_LEVELS_MATCH_CLOSED_SET;

function isProfileNodeKindValue(value: unknown): value is ProfileNodeKind {
	if (typeof value !== "string") return false;
	for (const kind of PROFILE_NODE_KINDS) {
		if (kind === value) return true;
	}
	return false;
}

function isBehaviorFallbackStrategyValue(
	value: unknown,
): value is BehaviorFallbackStrategy {
	if (typeof value !== "string") return false;
	for (const strategy of BEHAVIOR_FALLBACK_STRATEGIES) {
		if (strategy === value) return true;
	}
	return false;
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

/**
 * One profile kind's contribution to an outcome: the format's capability
 * level for the kind plus how many nodes of the kind the profile carried.
 * This is what makes failure and degradation statistics queryable by kind
 * (P5.1 acceptance criterion 4).
 */
export interface ExportCapabilityEntry {
	readonly kind: ProfileNodeKind;
	readonly level: ExporterCapabilityLevel;
	/** Non-negative count of nodes of this kind in the exported profile. */
	readonly count: number;
}

/** Frozen capability summary attached to every P5 outcome. */
export interface ExporterCapabilitySummary {
	/** Deterministically sorted (by kind), duplicate-free entry list. */
	readonly entries: readonly ExportCapabilityEntry[];
}

/**
 * Create a frozen capability summary. Entries are copied, validated
 * (non-negative integer counts, one entry per kind), sorted by kind for
 * determinism, and deeply frozen. Omitted input yields an empty summary.
 */
export function createExporterCapabilitySummary(
	entries?: readonly ExportCapabilityEntry[],
): ExporterCapabilitySummary {
	const seen = new Set<ProfileNodeKind>();
	const frozen: ExportCapabilityEntry[] = [];
	for (const entry of entries ?? []) {
		if (!isProfileNodeKindValue(entry.kind)) {
			throw new RangeError(
				`capability summary: unknown profile kind '${String(entry.kind)}'`,
			);
		}
		if (!isCapabilityLevelValue(entry.level)) {
			throw new RangeError(
				`capability summary: unknown capability level '${String(entry.level)}' for kind '${entry.kind}'`,
			);
		}
		if (seen.has(entry.kind)) {
			throw new RangeError(
				`capability summary: duplicate entry for kind '${entry.kind}'`,
			);
		}
		seen.add(entry.kind);
		if (!Number.isInteger(entry.count) || entry.count < 0) {
			throw new RangeError(
				`capability summary: non-negative integer count required for kind '${entry.kind}'`,
			);
		}
		frozen.push(
			Object.freeze({
				kind: entry.kind,
				level: entry.level,
				count: entry.count,
			}),
		);
	}
	frozen.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
	return Object.freeze({ entries: Object.freeze(frozen) });
}

/**
 * One applied fallback, aggregated by (kind, strategy): makes a lossy
 * outcome queryable — the host can ask which kinds degraded and by which
 * declared fallback strategy (RFC-3201 behavior contract).
 */
export interface ExportDegradation {
	readonly kind: ProfileNodeKind;
	/** The declared fallback strategy that was applied. */
	readonly strategy: BehaviorFallbackStrategy;
	readonly count: number;
}

function freezeDegradations(
	degradations: readonly ExportDegradation[],
): readonly ExportDegradation[] {
	const seen = new Set<string>();
	const frozen: ExportDegradation[] = [];
	for (const degradation of degradations) {
		if (!isProfileNodeKindValue(degradation.kind)) {
			throw new RangeError(
				`degradations: unknown profile kind '${String(degradation.kind)}'`,
			);
		}
		if (!isBehaviorFallbackStrategyValue(degradation.strategy)) {
			throw new RangeError(
				`degradations: unknown fallback strategy '${String(degradation.strategy)}' for kind '${degradation.kind}'`,
			);
		}
		const key = `${degradation.kind}\u0000${degradation.strategy}`;
		if (seen.has(key)) {
			throw new RangeError(
				`degradations: duplicate entry for kind '${degradation.kind}' with strategy '${degradation.strategy}'`,
			);
		}
		seen.add(key);
		if (!Number.isInteger(degradation.count) || degradation.count < 0) {
			throw new RangeError(
				`degradations: non-negative integer count required for kind '${degradation.kind}'`,
			);
		}
		frozen.push(
			Object.freeze({
				kind: degradation.kind,
				strategy: degradation.strategy,
				count: degradation.count,
			}),
		);
	}
	frozen.sort((a, b) => {
		if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
		if (a.strategy !== b.strategy) return a.strategy < b.strategy ? -1 : 1;
		return 0;
	});
	return Object.freeze(frozen);
}

/** Fields shared by every P5 outcome. */
interface ExportOutcomeShared {
	readonly mediaType: ExportMediaType;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: ExporterCapabilitySummary;
}

/** Input accepted by the outcome factories; `diagnostics`/`capabilities` optional. */
interface ExportOutcomeInputBase {
	readonly mediaType: ExportMediaType;
	readonly diagnostics?: readonly ExportDiagnostic[];
	readonly capabilities?: readonly ExportCapabilityEntry[];
}

function freezeOutcomeShared(
	input: ExportOutcomeInputBase,
): Readonly<ExportOutcomeShared> {
	if (!isExportMediaType(input.mediaType)) {
		throw new RangeError(
			`export outcome: unsupported media type '${String(input.mediaType)}'`,
		);
	}
	const diagnostics = input.diagnostics ?? [];
	for (const diagnostic of diagnostics) {
		if (
			typeof diagnostic.code !== "string" ||
			diagnostic.code.length === 0
		) {
			throw new RangeError(
				"export diagnostic: a non-empty stable catalog code is required",
			);
		}
		if (typeof diagnostic.path !== "string") {
			throw new RangeError(
				`export diagnostic '${diagnostic.code}': path must be a string profile path`,
			);
		}
	}
	return Object.freeze({
		mediaType: input.mediaType,
		diagnostics: Object.freeze(
			diagnostics.map((diagnostic) =>
				Object.freeze({ code: diagnostic.code, path: diagnostic.path }),
			),
		),
		capabilities: createExporterCapabilitySummary(input.capabilities),
	});
}

/** An export that produced output with no degradation. */
export interface ExportSuccess extends ExportOutcomeShared {
	readonly status: "success";
	readonly output: string;
}

/** An export that produced output but at least one behavior needed its declared fallback. */
export interface ExportLossy extends ExportOutcomeShared {
	readonly status: "lossy";
	readonly output: string;
	/** Non-empty, queryable per (kind, strategy). */
	readonly degradations: readonly ExportDegradation[];
}

/** An export that produced no output; at least one diagnostic explains why. */
export interface ExportFailure extends ExportOutcomeShared {
	readonly status: "failure";
	/** Non-empty: the reason(s) the export failed. */
	readonly diagnostics: readonly ExportDiagnostic[];
}

/**
 * The discriminated P5 outcome union (`status` is the discriminant).
 * `failure` carries no `output`; `lossy` keeps `output` plus queryable
 * degradation information. Every member is frozen by its factory.
 */
export type ExportOutcome = ExportSuccess | ExportLossy | ExportFailure;

/** Input accepted by {@link createExportSuccess}. */
export interface ExportSuccessInput extends ExportOutcomeInputBase {
	readonly output: string;
}

/** Input accepted by {@link createExportLossy}. */
export interface ExportLossyInput extends ExportOutcomeInputBase {
	readonly output: string;
	/** At least one degradation entry is required. */
	readonly degradations: readonly ExportDegradation[];
}

/** Input accepted by {@link createExportFailure}. */
export interface ExportFailureInput extends ExportOutcomeInputBase {
	/** At least one diagnostic is required. */
	readonly diagnostics: readonly ExportDiagnostic[];
}

/**
 * Create a frozen {@link ExportSuccess}. Diagnostics default to an empty
 * frozen array; provided diagnostics and capabilities are copied, validated
 * and frozen entry by entry, so the caller's arrays and objects are never
 * aliased or mutated.
 *
 * The factory accepts typed internal results: it fail-closed checks the
 * closed media type, the diagnostic shape (non-empty code, string path),
 * and the capability closed sets (profile kind, level, count), so JS
 * callers cannot smuggle unknown values into the frozen result. Validation
 * of untrusted configuration and diagnostics (option schema, RFC-3301
 * catalog code membership, JSON Pointer syntax) is owned by the RFC-5101
 * Story B validator.
 */
export function createExportSuccess(input: ExportSuccessInput): ExportSuccess {
	return Object.freeze({
		...freezeOutcomeShared(input),
		status: "success",
		output: input.output,
	});
}

/**
 * Create a frozen {@link ExportLossy}. Requires at least one degradation
 * entry (a lossy result without queryable degradation information is a
 * contract violation); duplicates per (kind, strategy) are rejected and the
 * list is sorted deterministically.
 */
export function createExportLossy(input: ExportLossyInput): ExportLossy {
	if (input.degradations.length === 0) {
		throw new RangeError(
			"export outcome: a lossy result must carry at least one degradation",
		);
	}
	const degradations = freezeDegradations(input.degradations);
	return Object.freeze({
		...freezeOutcomeShared(input),
		status: "lossy",
		output: input.output,
		degradations,
	});
}

/**
 * Create a frozen {@link ExportFailure}. Requires at least one diagnostic
 * (a failure without an explanation is a contract violation). No `output`
 * field is present on the result.
 */
export function createExportFailure(input: ExportFailureInput): ExportFailure {
	if (input.diagnostics.length === 0) {
		throw new RangeError(
			"export outcome: a failure result must carry at least one diagnostic",
		);
	}
	return Object.freeze({
		...freezeOutcomeShared(input),
		status: "failure",
	});
}

/**
 * The P5 exporter port. Implementations consume a validated profile brand,
 * a closed-set format, and closed-set options only — no DOM, network,
 * rules, source adapters, or handler registry access — and return a
 * discriminated, frozen {@link ExportOutcome}.
 */
export interface ProfileExporter {
	export(
		profile: ValidatedDocumentProfile,
		format: ExportFormat,
		options?: ExporterOptions,
	): ExportOutcome;
}
