/**
 * RFC-5101 Story B — the public exporter validation boundary
 * (profile validation adapter).
 *
 * This is the single boundary through which untrusted input becomes the
 * formal P5 exporter contract:
 *
 * - {@link validateExporterProfile} first runs the existing DOM-free
 *   `validateDocumentProfile` (RFC-3103, including the schema-version
 *   contract at `/schemaVersion`) and additionally requires an *explicit*
 *   `schemaVersion` (the profile validator alone allows omission for
 *   legacy-engine compatibility; the export boundary does not). Only a
 *   zero-issue profile is minted as a `ValidatedDocumentProfile`: the brand
 *   key is module-private here and never exported, and minting deep-copies
 *   then deep-freezes the validated JSON-shaped tree, so the caller's input
 *   is neither mutated nor frozen and the branded output shares no mutable
 *   alias with it at any level. An invalid profile fails here — it is never
 *   passed to (or guess-repaired by) a renderer.
 * - {@link validateExporterOptions} fail-closed validates the closed
 *   `ExporterOptions` schema (unknown keys at every level, unknown format
 *   namespace entries, `baseUrl` string, `includeFrontmatter` boolean,
 *   `failurePolicy` lossy|fail, markdown flavor legacy-markdown). Fields
 *   whose own key is present but whose value is `undefined` are rejected —
 *   nothing is silently defaulted, dropped, or coerced. Success returns the
 *   deep-frozen canonical options produced by the Story A factory. The
 *   standalone call rejects `undefined`/non-object input; only a *combined*
 *   request may omit `options` entirely to get defaults.
 * - {@link validateExporterRequest} validates both halves of one untrusted
 *   request (`unknown` in) and returns one success/failure union, ready for
 *   a `ProfileExporter` implementation.
 *
 * Module constraints:
 * - DOM-free: no DOM imports, no host globals, no concrete linkedom/JSDOM
 *   classes. The runtime dependency closure is `./validator` (RFC-3103,
 *   itself DOM-free and bounded by its traversal gates) and
 *   `exporters/contracts` (runtime-import-free). No source, rules,
 *   handlers, or registry dependencies.
 * - Fail-closed: every result is a frozen discriminated union; every
 *   failure carries stable `code` / JSON Pointer `path` / `message` and no
 *   brand is created.
 * - No `any`, no nested type assertions, no non-null assertions.
 *
 * Scope note (pending, not claimed done): full validation of *exporter
 * diagnostics* — RFC-3301 catalog code membership and JSON Pointer syntax
 * of `ExportDiagnostic` values — stays a declared responsibility of the
 * Story B boundary that is NOT implemented here; the RFC-3301 catalog does
 * not yet carry exporter-domain codes. This boundary validates renderer
 * *inputs* (profile + options) only.
 */

import type { DocumentProfile } from "../document";
import type { ProfileValidationIssueCode } from "./validator";
import { validateDocumentProfile } from "./validator";
import type {
	CommonExportOptions,
	ExportFailurePolicy,
	ExportFormatOptions,
	ExporterOptions,
	HtmlExportMode,
	HtmlFormatOptions,
	MarkdownFormatOptions,
	MarkdownFlavor,
	PlainFormatOptions,
} from "../../exporters/contracts";
import { createExporterOptions } from "../../exporters/contracts";
import { checkProfileCompatibility } from "../../compatibility/gate";
import { CURRENT_COMPATIBILITY_MANIFEST } from "../../compatibility/manifest";
import type { CompatibilityResult } from "../../compatibility/gate";

// ---------------------------------------------------------------------------
// Closed-set mirrors, pinned to the contracts option types by compile-time
// identity checks (same technique as the contracts module): if a closed set
// drifts, this file stops compiling instead of failing open at runtime.
// ---------------------------------------------------------------------------

/** `true` exactly when `Mirror` and `Closed` are the identical union. */
type ClosedSetIdentity<Mirror, Closed> = [Mirror] extends [Closed]
	? [Closed] extends [Mirror]
		? true
		: never
	: never;

/** The key set of a closed options type. */
type OptionKeys<T> = { [K in keyof T]-?: K }[keyof T];

/** Runtime mirror of the top-level {@link ExporterOptions} keys. */
const OPTION_KEYS = Object.freeze(["common", "formats"] as const);

/** Fails to compile unless the mirror matches `ExporterOptions` exactly. */
const OPTION_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof OPTION_KEYS)[number],
	OptionKeys<ExporterOptions>
> = true;
void OPTION_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link CommonExportOptions} keys. */
const COMMON_OPTION_KEYS = Object.freeze([
	"baseUrl",
	"includeFrontmatter",
	"failurePolicy",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const COMMON_OPTION_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof COMMON_OPTION_KEYS)[number],
	OptionKeys<CommonExportOptions>
> = true;
void COMMON_OPTION_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the `formats` namespace keys (closed format set). */
const FORMAT_NAMESPACE_KEYS = Object.freeze([
	"markdown",
	"plain",
	"html",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const FORMAT_NAMESPACE_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof FORMAT_NAMESPACE_KEYS)[number],
	OptionKeys<ExportFormatOptions>
> = true;
void FORMAT_NAMESPACE_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the `markdown` format option keys. */
const MARKDOWN_OPTION_KEYS = Object.freeze(["flavor"] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const MARKDOWN_OPTION_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof MARKDOWN_OPTION_KEYS)[number],
	OptionKeys<MarkdownFormatOptions>
> = true;
void MARKDOWN_OPTION_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the `plain` format option keys. */
const PLAIN_OPTION_KEYS = Object.freeze(["includeLinkUrls"] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const PLAIN_OPTION_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof PLAIN_OPTION_KEYS)[number],
	OptionKeys<PlainFormatOptions>
> = true;
void PLAIN_OPTION_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link HtmlExportMode} closed set. */
const HTML_EXPORT_MODES = Object.freeze(["fragment", "document"] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const HTML_EXPORT_MODES_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof HTML_EXPORT_MODES)[number],
	HtmlExportMode
> = true;
void HTML_EXPORT_MODES_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link HtmlFormatOptions} keys. */
const HTML_OPTION_KEYS = Object.freeze(["mode", "includeMetadata"] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const HTML_OPTION_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof HTML_OPTION_KEYS)[number],
	OptionKeys<HtmlFormatOptions>
> = true;
void HTML_OPTION_KEYS_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link ExportFailurePolicy} closed set. */
const FAILURE_POLICIES = Object.freeze(["lossy", "fail"] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const FAILURE_POLICIES_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof FAILURE_POLICIES)[number],
	ExportFailurePolicy
> = true;
void FAILURE_POLICIES_MATCH_CLOSED_SET;

/** Runtime mirror of the {@link MarkdownFlavor} closed set. */
const MARKDOWN_FLAVORS = Object.freeze([
	"legacy-markdown",
	"commonmark",
	"gfm",
	"obsidian",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const MARKDOWN_FLAVORS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof MARKDOWN_FLAVORS)[number],
	MarkdownFlavor
> = true;
void MARKDOWN_FLAVORS_MATCH_CLOSED_SET;

// ---------------------------------------------------------------------------
// The validated-profile brand (Story B mint).
// ---------------------------------------------------------------------------

/**
 * The validated-profile brand key. A real runtime symbol, but module-private
 * and never exported: Story A's contracts module re-exports only the
 * {@link ValidatedDocumentProfile} type, so no caller code can name this
 * key and only the minting below can attach it.
 */
const validatedProfileBrand = Symbol("defuddle.ValidatedDocumentProfile");

/**
 * A `DocumentProfile` that passed `validateDocumentProfile` with zero
 * issues (explicit schema version included). Opaque: plain `DocumentProfile`
 * objects, `NormalizedHtml` strings and DOM `Document` values are not
 * assignable here — a renderer can never be asked to guess-repair an
 * invalid profile, invalid input fails at the boundary instead.
 */
export type ValidatedDocumentProfile = Readonly<DocumentProfile> & {
	readonly [validatedProfileBrand]: true;
};

// ---------------------------------------------------------------------------
// Issue and result types (frozen, discriminated unions).
// ---------------------------------------------------------------------------

/**
 * Closed set of stable codes this boundary emits for request/profile/option
 * issues. Profile issues pass through with the RFC-3103 validator's own
 * codes ({@link ProfileValidationIssueCode}).
 */
export type ExporterBoundaryIssueCode =
	| "request-not-an-object"
	| "request-unexpected-property"
	| "options-not-an-object"
	| "options-unexpected-property"
	| "options-common-not-an-object"
	| "options-formats-not-an-object"
	| "options-markdown-not-an-object"
	| "options-plain-not-an-object"
	| "options-plain-include-link-urls-not-boolean"
	| "options-html-not-an-object"
	| "options-html-mode-unknown"
	| "options-html-include-metadata-not-boolean"
	| "options-base-url-invalid"
	| "options-include-frontmatter-not-boolean"
	| "options-failure-policy-unknown"
	| "options-markdown-flavor-unknown";

/** One frozen exporter-boundary validation issue. */
export interface ExporterValidationIssue {
	/**
	 * Stable machine-readable code: the RFC-3103 validator's code when the
	 * issue comes from profile validation, or an
	 * {@link ExporterBoundaryIssueCode} when it comes from this boundary.
	 */
	readonly code: ProfileValidationIssueCode | ExporterBoundaryIssueCode;
	/**
	 * JSON Pointer path: `"$"` marks the whole validated object in the
	 * standalone profile/options validators; in a combined request, profile
	 * and option issues are re-rooted under `/profile` and `/options`.
	 */
	readonly path: string;
	readonly message: string;
}

/** Shared failure member: stable frozen issues, no brand, no output. */
export interface ExporterValidationFailure {
	readonly status: "failure";
	/** Non-empty, frozen, deterministic. */
	readonly issues: readonly ExporterValidationIssue[];
}

/** `validateExporterProfile` success: the branded profile and nothing else. */
export interface ExporterProfileValidationSuccess {
	readonly status: "success";
	/**
	 * Deep-copied, deeply frozen validated profile carrying the
	 * module-private brand. The input object (and every nested object in
	 * it) is never mutated or frozen, and no level of the branded output
	 * aliases a mutable input object.
	 */
	readonly profile: ValidatedDocumentProfile;
}

/** Discriminated result of {@link validateExporterProfile}. */
export type ExporterProfileValidationResult =
	ExporterProfileValidationSuccess | ExporterValidationFailure;

/** `validateExporterOptions` success: deep-frozen canonical options. */
export interface ExporterOptionsValidationSuccess {
	readonly status: "success";
	/**
	 * Canonical form from the Story A factory: defaults applied to *omitted*
	 * fields only, values copied (never aliased), whole tree deeply frozen,
	 * closed field set.
	 */
	readonly options: ExporterOptions;
}

/** Discriminated result of {@link validateExporterOptions}. */
export type ExporterOptionsValidationResult =
	ExporterOptionsValidationSuccess | ExporterValidationFailure;

/** `validateExporterRequest` success: branded profile + canonical options. */
export interface ExporterRequestValidationSuccess {
	readonly status: "success";
	readonly profile: ValidatedDocumentProfile;
	readonly options: ExporterOptions;
}

/** Discriminated result of {@link validateExporterRequest}. */
export type ExporterRequestValidationResult =
	ExporterRequestValidationSuccess | ExporterValidationFailure;

// ---------------------------------------------------------------------------
// Helpers (same semantics as the RFC-3103 validator's private helpers).
// ---------------------------------------------------------------------------

/** Escape a path segment per RFC 6901. */
function pointerSegment(segment: string): string {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** `true` exactly when `key` is an own property of `record`. */
function hasOwnKey(record: Record<string, unknown>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(record, key);
}

/** Runtime-safe own-property read; `undefined` for non-own properties. */
function propertyOf(record: Record<string, unknown>, key: string): unknown {
	return hasOwnKey(record, key) ? record[key] : undefined;
}

// ---------------------------------------------------------------------------
// RFC-5303 compatibility gate wiring (pre-validation, fail-closed).
// ---------------------------------------------------------------------------

/**
 * Map an incompatible RFC-5303 gate result onto the RFC-3103 issue codes this
 * boundary already emits, so the gate adds coverage (notably minors older
 * than the manifest's `minCompatibleMinor`) without introducing new codes or
 * changing any existing message. `undefined` when the gate is compatible.
 */
function profileCompatibilityIssue(
	gate: CompatibilityResult,
): ExporterValidationIssue | undefined {
	if (gate.status === "compatible") return undefined;
	const code: ProfileValidationIssueCode =
		gate.error.code === "profile-major-unsupported"
			? "unsupported-schema-major"
			: gate.error.code === "profile-minor-unsupported"
				? "unsupported-schema-minor"
				: "invalid-schema-version";
	return Object.freeze({
		code,
		path: "/schemaVersion",
		message: gate.error.message,
	});
}


/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** Create one frozen boundary issue (stable code, JSON Pointer path, message). */
function makeIssue(
	code: ProfileValidationIssueCode | ExporterBoundaryIssueCode,
	path: string,
	message: string,
): ExporterValidationIssue {
	return Object.freeze({ code, path, message });
}

/** Fail-closed guard for the {@link ExportFailurePolicy} closed set. */
function isFailurePolicyValue(value: unknown): value is ExportFailurePolicy {
	if (typeof value !== "string") return false;
	for (const policy of FAILURE_POLICIES) {
		if (policy === value) return true;
	}
	return false;
}

/** Fail-closed guard for the {@link HtmlExportMode} closed set. */
function isHtmlExportModeValue(value: unknown): value is HtmlExportMode {
	if (typeof value !== "string") return false;
	for (const mode of HTML_EXPORT_MODES) {
		if (mode === value) return true;
	}
	return false;
}

/** Fail-closed guard for the {@link MarkdownFlavor} closed set. */
function isMarkdownFlavorValue(value: unknown): value is MarkdownFlavor {
	if (typeof value !== "string") return false;
	for (const flavor of MARKDOWN_FLAVORS) {
		if (flavor === value) return true;
	}
	return false;
}

/**
 * Deep-copy one plain JSON-shaped value and freeze every level of the copy.
 *
 * The input is only ever read: nothing in it is mutated or frozen, and the
 * returned tree shares no object (or array) with it, so a later mutation of
 * the input can never reach the frozen copy. Only called on values already
 * proven plain and acyclic by the bounded RFC-3103 validator (its depth and
 * node-count gates bound the recursion). Non-primitive non-JSON values
 * cannot occur on a validated profile path; symbol-keyed properties (used
 * by the brand) are copied and frozen with their object.
 */
function deepCloneFrozen(value: unknown): unknown {
	if (Array.isArray(value)) {
		const items: unknown[] = [];
		for (const item of value) {
			items.push(deepCloneFrozen(item));
		}
		return Object.freeze(items);
	}
	if (typeof value === "object" && value !== null) {
		const source = value as Record<PropertyKey, unknown>;
		const copy: Record<PropertyKey, unknown> = {};
		for (const key of Object.getOwnPropertyNames(source)) {
			copy[key] = deepCloneFrozen(source[key]);
		}
		for (const key of Object.getOwnPropertySymbols(source)) {
			copy[key] = deepCloneFrozen(source[key]);
		}
		return Object.freeze(copy);
	}
	return value;
}

/**
 * Mint the opaque brand on a deep copy (deeply frozen) of an already
 * zero-issue profile. The input object is never mutated, never frozen, and
 * never aliased by the result at any nesting level.
 */
function mintValidatedProfile(profile: unknown): ValidatedDocumentProfile {
	const cloned = deepCloneFrozen({
		...(profile as Readonly<DocumentProfile>),
		[validatedProfileBrand]: true,
	});
	return cloned as ValidatedDocumentProfile;
}

// ---------------------------------------------------------------------------
// Option schema validation (fail-closed, no normalization).
// ---------------------------------------------------------------------------

/** Report unknown keys on a closed options record, in sorted order. */
function checkClosedOptionKeys(
	record: Record<string, unknown>,
	allowedKeys: readonly string[],
	path: string,
	what: string,
	issues: ExporterValidationIssue[],
): void {
	const known = new Set(allowedKeys);
	for (const key of Object.keys(record)
		.filter((key) => !known.has(key))
		.sort()) {
		issues.push(
			makeIssue(
				"options-unexpected-property",
				`${path}/${pointerSegment(key)}`,
				`unexpected property '${key}' on ${what}`,
			),
		);
	}
}

/**
 * Validate the closed `ExporterOptions` schema over an untrusted value.
 * Returns a frozen issue list; empty means the value is a closed, well-typed
 * options object. Semantics:
 *
 * - Unknown keys at every level fail (`options-unexpected-property`).
 * - Namespace fields (`common`, `formats`, `formats.markdown`) whose own key
 *   exists but whose value is not a plain object fail — an explicit
 *   `undefined` is never silently treated as "omitted".
 * - Leaf fields (`baseUrl`, `includeFrontmatter`, `failurePolicy`,
 *   `flavor`) whose own key exists must carry a closed-set, correctly typed
 *   value; `undefined` values fail the type check instead of defaulting.
 */
function validateOptionsSchema(
	input: unknown,
): readonly ExporterValidationIssue[] {
	const issues: ExporterValidationIssue[] = [];
	const record = asRecord(input);
	if (record === undefined) {
		issues.push(
			makeIssue(
				"options-not-an-object",
				"$",
				"exporter options must be a plain object",
			),
		);
		return Object.freeze(issues);
	}
	checkClosedOptionKeys(record, OPTION_KEYS, "", "exporter options", issues);

	if (hasOwnKey(record, "common")) {
		const commonRecord = asRecord(propertyOf(record, "common"));
		if (commonRecord === undefined) {
			issues.push(
				makeIssue(
					"options-common-not-an-object",
					"/common",
					"common options must be a plain object",
				),
			);
		} else {
			checkClosedOptionKeys(
				commonRecord,
				COMMON_OPTION_KEYS,
				"/common",
				"common options",
				issues,
			);
			if (hasOwnKey(commonRecord, "baseUrl")) {
				const baseUrl = propertyOf(commonRecord, "baseUrl");
				if (typeof baseUrl !== "string" || baseUrl.length === 0) {
					issues.push(
						makeIssue(
							"options-base-url-invalid",
							"/common/baseUrl",
							"baseUrl must be a non-empty string",
						),
					);
				}
			}
			if (hasOwnKey(commonRecord, "includeFrontmatter")) {
				const includeFrontmatter = propertyOf(
					commonRecord,
					"includeFrontmatter",
				);
				if (typeof includeFrontmatter !== "boolean") {
					issues.push(
						makeIssue(
							"options-include-frontmatter-not-boolean",
							"/common/includeFrontmatter",
							"includeFrontmatter must be a boolean",
						),
					);
				}
			}
			if (hasOwnKey(commonRecord, "failurePolicy")) {
				const failurePolicy = propertyOf(commonRecord, "failurePolicy");
				if (!isFailurePolicyValue(failurePolicy)) {
					issues.push(
						makeIssue(
							"options-failure-policy-unknown",
							"/common/failurePolicy",
							"failurePolicy must be 'lossy' or 'fail'",
						),
					);
				}
			}
		}
	}

	if (hasOwnKey(record, "formats")) {
		const formatsRecord = asRecord(propertyOf(record, "formats"));
		if (formatsRecord === undefined) {
			issues.push(
				makeIssue(
					"options-formats-not-an-object",
					"/formats",
					"format options namespace must be a plain object",
				),
			);
		} else {
			checkClosedOptionKeys(
				formatsRecord,
				FORMAT_NAMESPACE_KEYS,
				"/formats",
				"format options namespace",
				issues,
			);
			if (hasOwnKey(formatsRecord, "markdown")) {
				const markdownRecord = asRecord(
					propertyOf(formatsRecord, "markdown"),
				);
				if (markdownRecord === undefined) {
					issues.push(
						makeIssue(
							"options-markdown-not-an-object",
							"/formats/markdown",
							"markdown format options must be a plain object",
						),
					);
				} else {
					checkClosedOptionKeys(
						markdownRecord,
						MARKDOWN_OPTION_KEYS,
						"/formats/markdown",
						"markdown format options",
						issues,
					);
					if (hasOwnKey(markdownRecord, "flavor")) {
						const flavor = propertyOf(markdownRecord, "flavor");
						if (!isMarkdownFlavorValue(flavor)) {
							issues.push(
								makeIssue(
									"options-markdown-flavor-unknown",
									"/formats/markdown/flavor",
									"flavor must be 'legacy-markdown', 'commonmark', 'gfm' or 'obsidian'",
								),
							);
						}
					}
				}
			}
			if (hasOwnKey(formatsRecord, "plain")) {
				const plainRecord = asRecord(
					propertyOf(formatsRecord, "plain"),
				);
				if (plainRecord === undefined) {
					issues.push(
						makeIssue(
							"options-plain-not-an-object",
							"/formats/plain",
							"plain format options must be a plain object",
						),
					);
				} else {
					checkClosedOptionKeys(
						plainRecord,
						PLAIN_OPTION_KEYS,
						"/formats/plain",
						"plain format options",
						issues,
					);
					if (hasOwnKey(plainRecord, "includeLinkUrls")) {
						const includeLinkUrls = propertyOf(
							plainRecord,
							"includeLinkUrls",
						);
						if (typeof includeLinkUrls !== "boolean") {
							issues.push(
								makeIssue(
									"options-plain-include-link-urls-not-boolean",
									"/formats/plain/includeLinkUrls",
									"includeLinkUrls must be a boolean",
								),
							);
						}
					}
				}
			}
			if (hasOwnKey(formatsRecord, "html")) {
			const htmlRecord = asRecord(
				propertyOf(formatsRecord, "html"),
			);
			if (htmlRecord === undefined) {
				issues.push(
					makeIssue(
						"options-html-not-an-object",
						"/formats/html",
						"html format options must be a plain object",
					),
				);
			} else {
				checkClosedOptionKeys(
					htmlRecord,
					HTML_OPTION_KEYS,
					"/formats/html",
					"html format options",
					issues,
				);
				if (hasOwnKey(htmlRecord, "mode")) {
					const mode = propertyOf(htmlRecord, "mode");
					if (!isHtmlExportModeValue(mode)) {
						issues.push(
							makeIssue(
								"options-html-mode-unknown",
								"/formats/html/mode",
								"mode must be 'fragment' or 'document'",
							),
						);
						}
					}
					if (hasOwnKey(htmlRecord, "includeMetadata")) {
						const includeMetadata = propertyOf(
							htmlRecord,
							"includeMetadata",
						);
						if (typeof includeMetadata !== "boolean") {
							issues.push(
								makeIssue(
									"options-html-include-metadata-not-boolean",
									"/formats/html/includeMetadata",
									"includeMetadata must be a boolean",
								),
							);
						}
					}
				}
			}
		}
	}

	return Object.freeze(issues);
}

// ---------------------------------------------------------------------------
// Public validation API.
// ---------------------------------------------------------------------------

/**
 * Validate one untrusted value as an exporter input profile.
 *
 * Runs the existing DOM-free `validateDocumentProfile` (which already
 * checks the `schemaVersion` contract when present) and additionally
 * requires an explicit `schemaVersion` — the profile validator's
 * "absent means legacy-engine" escape hatch does not apply at the export
 * boundary. Any reported issue returns the frozen issues under the
 * `failure` discriminant without minting a brand; only a zero-issue profile
 * becomes a `ValidatedDocumentProfile` (deep-copied and deeply frozen; the
 * input is untouched). No renderer is called from here.
 */
export function validateExporterProfile(
	input: unknown,
): ExporterProfileValidationResult {
	const issues: ExporterValidationIssue[] = [];
	const record = asRecord(input);
	if (record === undefined) {
		issues.push(
			makeIssue(
				"not-an-object",
				"$",
				"document profile must be an object",
			),
		);
		return Object.freeze({
			status: "failure",
			issues: Object.freeze(issues),
		});
	}
	const profileIssues = validateDocumentProfile(input);
	for (const entry of profileIssues) {
		issues.push(entry);
	}
	// RFC-5303: fail-closed compatibility gate against the current manifest.
	// Runs before the brand is minted; its result is only surfaced when the
	// RFC-3103 validator did not already reject the schemaVersion (preserving
	// every existing issue code and message), which adds rejection for Profile
	// minors older than the manifest's minCompatibleMinor.
	if (hasOwnKey(record, "schemaVersion")) {
		const gate = checkProfileCompatibility(input, CURRENT_COMPATIBILITY_MANIFEST);
		const gateIssue = profileCompatibilityIssue(gate);
		if (
			gateIssue !== undefined &&
			!issues.some((entry) => entry.path === "/schemaVersion")
		) {
			issues.push(gateIssue);
		}
	}
	if (!hasOwnKey(record, "schemaVersion")) {
		issues.push(
			makeIssue(
				"missing-field",
				"/schemaVersion",
				"missing required field 'schemaVersion' (an explicit schema version is required at the export boundary)",
			),
		);
	}
	if (issues.length > 0) {
		return Object.freeze({
			status: "failure",
			issues: Object.freeze(issues),
		});
	}
	return Object.freeze({
		status: "success",
		profile: mintValidatedProfile(record),
	});
}

/**
 * Validate one untrusted value as closed `ExporterOptions` and canonicalize
 * it. Unknown fields, unknown format-namespace entries, present-but-
 * `undefined` fields, and mistyped values all fail closed (never dropped,
 * defaulted, or coerced); a standalone call also rejects `undefined` /
 * non-object input. Success returns the deep-frozen canonical options from
 * the Story A factory. (Omit the whole options object — do not pass
 * `undefined` — when defaults are wanted.)
 */
export function validateExporterOptions(
	input: unknown,
): ExporterOptionsValidationResult {
	const issues = validateOptionsSchema(input);
	if (issues.length > 0) {
		return Object.freeze({ status: "failure", issues });
	}
	return Object.freeze({
		status: "success",
		options: createExporterOptions(input as ExporterOptions),
	});
}

/**
 * Validate one untrusted export request (profile + options) at the public
 * boundary. The input is fully `unknown` — this is the trust boundary.
 *
 * Both halves are always checked so a single failure result explains
 * everything: profile issues keep the RFC-3103 codes (plus the explicit
 * `schemaVersion` requirement) and are re-rooted under `/profile`; option
 * issues are re-rooted under `/options` (only when an `options` own key is
 * present — a request that omits `options` entirely uses the defaults).
 * Success mints the brand and canonicalizes the options; failure creates no
 * brand.
 */
export function validateExporterRequest(
	input: unknown,
): ExporterRequestValidationResult {
	const record = asRecord(input);
	if (record === undefined) {
		return Object.freeze({
			status: "failure",
			issues: Object.freeze([
				makeIssue(
					"request-not-an-object",
					"$",
					"exporter request must be a plain object",
				),
			]),
		});
	}
	const issues: ExporterValidationIssue[] = [];
	for (const key of Object.keys(record)
		.filter((key) => key !== "profile" && key !== "options")
		.sort()) {
		issues.push(
			makeIssue(
				"request-unexpected-property",
				`/${pointerSegment(key)}`,
				`unexpected property '${key}' on exporter request`,
			),
		);
	}

	const profileValue = propertyOf(record, "profile");
	const profileRecord = asRecord(profileValue);
	if (profileRecord === undefined) {
		issues.push(
			Object.freeze({
				code: "not-an-object" as const,
				path: "/profile",
				message: "document profile must be an object",
			}),
		);
	} else {
		for (const entry of validateDocumentProfile(profileValue)) {
			issues.push(
				Object.freeze({
					code: entry.code,
					path:
						entry.path === "$"
							? "/profile"
							: `/profile${entry.path}`,
					message: entry.message,
				}),
			);
		}
		if (!hasOwnKey(profileRecord, "schemaVersion")) {
			issues.push(
				makeIssue(
					"missing-field",
					"/profile/schemaVersion",
					"missing required field 'schemaVersion' (an explicit schema version is required at the export boundary)",
				),
			);
		}
	}

	const optionsPresent = hasOwnKey(record, "options");
	if (optionsPresent) {
		for (const entry of validateOptionsSchema(
			propertyOf(record, "options"),
		)) {
			issues.push(
				Object.freeze({
					code: entry.code,
					path:
						entry.path === "$"
							? "/options"
							: `/options${entry.path}`,
					message: entry.message,
				}),
			);
		}
	}

	if (issues.length > 0) {
		return Object.freeze({
			status: "failure",
			issues: Object.freeze(issues),
		});
	}
	const optionsValue = propertyOf(record, "options");
	return Object.freeze({
		status: "success",
		profile: mintValidatedProfile(propertyOf(record, "profile")),
		options:
			optionsValue === undefined
				? createExporterOptions(undefined)
				: createExporterOptions(optionsValue as ExporterOptions),
	});
}
