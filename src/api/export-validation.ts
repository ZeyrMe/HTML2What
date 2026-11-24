/**
 * Export request boundary: validate closed options and compose them with the
 * Profile-owned validator before selecting a renderer. Issues preserve their
 * stable codes and are rooted under /profile and /options for combined requests.
 */
import type { ProfileValidationIssueCode } from '../profile/validation/validator';
import { validateProfile, type ValidatedDocumentProfile } from '../profile/validation/validated-profile';

import type {
	CommonExportOptions,
	ExportFailurePolicy,
	ExportFormatOptions,
	ExporterOptions,
	HtmlExportMode,
	HtmlFormatOptions,
	PlainFormatOptions,
} from "../exporters/contracts";
import { createExporterOptions } from "../exporters/contracts";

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
	"plain",
	"html",
] as const);

/** Fails to compile unless the mirror matches the type exactly. */
const FORMAT_NAMESPACE_KEYS_MATCH_CLOSED_SET: ClosedSetIdentity<
	(typeof FORMAT_NAMESPACE_KEYS)[number],
	OptionKeys<ExportFormatOptions>
> = true;
void FORMAT_NAMESPACE_KEYS_MATCH_CLOSED_SET;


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
	| "options-plain-not-an-object"
	| "options-plain-include-link-urls-not-boolean"
	| "options-html-not-an-object"
	| "options-html-mode-unknown"
	| "options-html-include-metadata-not-boolean"
	| "options-base-url-invalid"
	| "options-include-frontmatter-not-boolean"
	| "options-failure-policy-unknown";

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
 * - Namespace fields (`common`, `formats`) whose own key
 *   exists but whose value is not a plain object fail — an explicit
 *   `undefined` is never silently treated as "omitted".
 * - Leaf fields (`baseUrl`, `includeFrontmatter`, `failurePolicy`) whose
 *   own key exists must carry a closed-set, correctly typed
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
 * everything: profile issues keep the RFC-3103 codes (including the
 * RFC-6201 required explicit `schemaVersion`) and are re-rooted under
 * `/profile`; option issues are re-rooted under `/options` (only when an `options` own key is
 * present — a request that omits `options` entirely uses the defaults).
 * Success returns the branded Profile and canonical options; failure exposes
 * neither.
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

	const profileResult = validateProfile(propertyOf(record, "profile"));
	if (profileResult.status === "failure") {
		for (const entry of profileResult.issues) {
			issues.push(Object.freeze({
				code: entry.code,
				path: entry.path === "$" ? "/profile" : `/profile${entry.path}`,
				message: entry.message,
			}));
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

	if (issues.length > 0 || profileResult.status === "failure") {
		return Object.freeze({
			status: "failure",
			issues: Object.freeze(issues),
		});
	}
	const optionsValue = propertyOf(record, "options");
	return Object.freeze({
		status: "success",
		profile: profileResult.profile,
		options:
			optionsValue === undefined
				? createExporterOptions(undefined)
				: createExporterOptions(optionsValue as ExporterOptions),
	});
}
