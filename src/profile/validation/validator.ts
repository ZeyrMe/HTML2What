/**
 * RFC-3103 Story A — DOM-free runtime Profile validator.
 *
 * Pure, fail-closed structural validation for RFC-3101 `ProfileNode`s and
 * RFC-3102 `DocumentProfile`s over untrusted input (`unknown`):
 *
 * - Every check reports a typed, frozen issue carrying a stable `code` and a
 *   JSON Pointer–style `path`; issues are emitted in deterministic
 *   declaration/traversal order, so output is golden-testable.
 * - Fail closed: illegal kinds, missing/mistyped required fields, dangerous
 *   URL schemes, wrong block/inline nesting and unknown extra properties all
 *   produce issues. Nothing is deleted, repaired or coerced.
 * - No DOM, network, rules or exporter dependencies; no module-level mutable
 *   state; no `any`, nested assertions or non-null assertions.
 *
 * Story B adds cross-cutting global checks in
 * {@link validateProfileGlobalInvariants}: duplicate NodeId detection across
 * the content tree, duplicate ids in the `resources` / `footnotes` /
 * `provenance` collections, dangling footnote/node references, and a
 * bounded depth (cycle) guard.
 *
 * Story C adds the Profile data-contract schema version (independent of the
 * NPM package version): {@link PROFILE_SCHEMA_VERSION} declares the version
 * this validator implements, {@link checkProfileSchemaVersion} is the stable
 * compatibility check, and `schemaVersion` is a required top-level profile
 * field — an absent version fails closed with `missing-field` at the stable
 * path `/schemaVersion` (no "absent means current" backward-compatibility
 * escape hatch). Unknown majors / incompatible future minors report stable
 * codes at the same path. Story C also turns the depth guard into an
 * explicit, configurable gate pair — `maxDepth` and `maxNodes` via
 * {@link ProfileValidationLimits} — so random or hostile Profiles cannot
 * cause unbounded work or stack overflow, while default limits keep
 * legal Profiles validating exactly as before.
 */

import type { ProfileNodeKind } from "../nodes";
import { isProfileNodeKind, isValidNodeId } from "../nodes";
// RFC-3203 Story B: the URL scheme policy (allowed set + evasion-proof
// scheme extraction) is centralized in the DOM-free security policy module;
// the validator enforces exactly the same scheme set as Profile admission
// (VALIDATOR_ALLOWED_URL_SCHEMES), so an admitted URL can never be flagged
// here and the two layers cannot drift apart silently.
import { extractUrlScheme, VALIDATOR_ALLOWED_URL_SCHEMES } from "../security";
// RFC-3302 Story B: provenance ref format policy lives with the provenance
// model (DOM-free, pure), so the validator enforces exactly the stable-id
// format the store mints and the two layers cannot drift apart.
import { isValidProvenanceId } from "../../diagnostics/provenance";
// RFC-5102 Story C: the canonical `fn<n>` footnote-definition id format is
// minted by the RFC-3102 reference registry; the validator enforces exactly
// that format so a malformed id can never reach an exporter.
import { isValidFootnoteId } from "../references";
/** Closed set of stable validator issue codes. */
export type ProfileValidationIssueCode =
	| "not-an-object"
	| "invalid-kind"
	| "unexpected-property"
	| "invalid-node-id"
	| "invalid-location"
	| "missing-field"
	| "invalid-field-type"
	| "invalid-heading-level"
	| "invalid-callout-kind"
	| "invalid-callout-title"
	| "invalid-callout-fold"
	| "invalid-metadata-key"
	| "invalid-metadata-confidence"
	| "dangerous-url"
	| "invalid-language"
	| "invalid-latex"
	| "invalid-footnote-reference"
	| "invalid-child"
	| "duplicate-node-id"
	| "duplicate-resource-id"
	| "duplicate-footnote-id"
	| "duplicate-provenance-id"
	| "invalid-provenance-ref"
	| "dangling-provenance-reference"
	| "provenance-confidence-conflict"
	| "dangling-node-reference"
	| "dangling-footnote-reference"
	| "invalid-footnote-id"
	| "invalid-footnote-label"
	| "depth-exceeded"
	| "node-count-exceeded"
	| "invalid-schema-version"
	| "unsupported-schema-major"
	| "unsupported-schema-minor";

/** One frozen validation issue: stable code, JSON Pointer path, message. */
export interface ProfileValidationIssue {
	readonly code: ProfileValidationIssueCode;
	/** JSON Pointer style path of the offending value (e.g. `/content/children/2/href`). */
	readonly path: string;
	readonly message: string;
}

/** Basic language tag shape for `codeBlock.language` (letters, digits, `+ # . - _`). */
const LANGUAGE_PATTERN = /^[a-zA-Z0-9+#._\-]{1,64}$/;

/** Max serialized length accepted for latex `value` fields. */
const MAX_LATEX_LENGTH = 100_000;

/** Latex source must be a printable-ish string: no C0/C1 control characters. */
const CONTROL_CHARACTER_PATTERN =
	/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

/** Escape a path segment per RFC 6901. */
function pointerSegment(segment: string): string {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** Runtime-safe property read; returns `undefined` for non-own properties. */
function propertyOf(record: Record<string, unknown>, key: string): unknown {
	return Object.prototype.hasOwnProperty.call(record, key)
		? record[key]
		: undefined;
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** Create one frozen issue. */
function issue(
	code: ProfileValidationIssueCode,
	path: string,
	message: string,
): ProfileValidationIssue {
	return Object.freeze({ code, path, message });
}

/**
 * Serialize one issue as deterministic JSON with fixed key order
 * `code`, `path`, `message`. Safe for golden tests and stable logs.
 */
export function serializeProfileValidationIssue(
	entry: ProfileValidationIssue,
): string {
	return JSON.stringify({
		code: entry.code,
		path: entry.path,
		message: entry.message,
	});
}

// ---------------------------------------------------------------------------
// Story C — schema version contract and compatibility check
// ---------------------------------------------------------------------------

import { PROFILE_SCHEMA_VERSION, type ProfileSchemaVersion } from "../document";

// Re-exported for API stability: callers that imported the version from the
// validator keep working, and both spellings are provably the same constant
// (see `tests/unit/profile-schema-version-single-source.test.ts`).
export { PROFILE_SCHEMA_VERSION };
export type { ProfileSchemaVersion };

/** Result of {@link checkProfileSchemaVersion}. */
export interface ProfileSchemaCompatibility {
	readonly compatible: boolean;
	/** Present exactly when `compatible` is false; stable code and path. */
	readonly issue?: ProfileValidationIssue;
}

/**
 * Check an untrusted `schemaVersion` value against the supported versions.
 *
 * - Invalid shape (non-object, non-integer or negative `major`/`minor`, extra
 *   properties) → `invalid-schema-version` at `/schemaVersion`.
 * - Unknown major → `unsupported-schema-major` at `/schemaVersion`.
 * - Known major but a future minor newer than the newest supported minor for
 *   that major → `unsupported-schema-minor` at `/schemaVersion` (the
 *   validator cannot vouch for features it does not know).
 * - Otherwise compatible.
 *
 * Default supported set: only {@link PROFILE_SCHEMA_VERSION}.
 */
export function checkProfileSchemaVersion(
	input: unknown,
	supported: readonly ProfileSchemaVersion[] = [{ major: 1, minor: 2 }, PROFILE_SCHEMA_VERSION],
): ProfileSchemaCompatibility {
	const record = asRecord(input);
	if (record === undefined) {
		return {
			compatible: false,
			issue: issue(
				"invalid-schema-version",
				"/schemaVersion",
				"schema version must be an object with integer 'major' and 'minor'",
			),
		};
	}
	const major = propertyOf(record, "major");
	const minor = propertyOf(record, "minor");
	if (
		typeof major !== "number" ||
		!Number.isInteger(major) ||
		major < 0 ||
		typeof minor !== "number" ||
		!Number.isInteger(minor) ||
		minor < 0
	) {
		return {
			compatible: false,
			issue: issue(
				"invalid-schema-version",
				"/schemaVersion",
				"schema version must have nonnegative integer 'major' and 'minor'",
			),
		};
	}
	for (const key of Object.keys(record)
		.filter((key) => key !== "major" && key !== "minor")
		.sort()) {
		return {
			compatible: false,
			issue: issue(
				"unexpected-property",
				`/schemaVersion/${pointerSegment(key)}`,
				`unexpected property '${key}' on schema version`,
			),
		};
	}
	const knownMajor = supported.find((version) => version.major === major);
	if (knownMajor === undefined) {
		return {
			compatible: false,
			issue: issue(
				"unsupported-schema-major",
				"/schemaVersion",
				`schema major version ${major} is unknown (supported majors: ${[
					...new Set(supported.map((version) => version.major)),
				]
					.sort((a, b) => a - b)
					.join(", ")})`,
			),
		};
	}
	if (minor > knownMajor.minor) {
		return {
			compatible: false,
			issue: issue(
				"unsupported-schema-minor",
				"/schemaVersion",
				`schema version ${major}.${minor} is newer than supported ${knownMajor.major}.${knownMajor.minor}`,
			),
		};
	}
	return { compatible: true };
}

// ---------------------------------------------------------------------------
// Story C — configurable traversal gates (depth + node count)
// ---------------------------------------------------------------------------

/** Optional per-call limits for {@link validateProfileNode} and friends. */
export interface ProfileValidationLimits {
	/** Max content-tree depth (document root is depth 0). */
	readonly maxDepth?: number;
	/** Max total visited nodes across one validation pass. */
	readonly maxNodes?: number;
}

/** Default depth gate; equals the historical Story B guard for compat. */
const DEFAULT_MAX_NODE_DEPTH = 256;

/** Default node-count gate (fuzz/DoS bound; legal profiles stay far below). */
const DEFAULT_MAX_NODE_COUNT = 100_000;

/** Mutable traversal budget shared by one validation pass. */
interface TraversalBudget {
	readonly maxDepth: number;
	readonly maxNodes: number;
	visited: number;
	countReported: boolean;
	readonly versionedFields: string[];
	readonly internalLinks: { target: unknown; href: unknown; path: string }[];
}

/** Positive-integer filter for caller-supplied limits. */
function positiveInteger(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isInteger(value) && value >= 1
		? value
		: undefined;
}

/** Build a traversal budget from optional caller limits (invalid → default). */
function createBudget(
	limits: ProfileValidationLimits | undefined,
): TraversalBudget {
	return {
		maxDepth: positiveInteger(limits?.maxDepth) ?? DEFAULT_MAX_NODE_DEPTH,
		maxNodes: positiveInteger(limits?.maxNodes) ?? DEFAULT_MAX_NODE_COUNT,
		visited: 0,
		countReported: false,
		internalLinks: [],
		versionedFields: [],
	};
}

/**
 * Depth + node-count gate shared by every recursive walker. Returns false
 * when traversal into this node must stop; reports `depth-exceeded` at most
 * once per offending path and `node-count-exceeded` at most once per pass.
 */
function withinBudget(
	budget: TraversalBudget,
	depth: number,
	path: string,
	emitDepthIssue: boolean,
	issues: ProfileValidationIssue[],
): boolean {
	if (budget.visited >= budget.maxNodes) {
		if (!budget.countReported) {
			budget.countReported = true;
			issues.push(
				issue(
					"node-count-exceeded",
					path,
					`content tree exceeds maximum node count ${budget.maxNodes}`,
				),
			);
		}
		return false;
	}
	budget.visited += 1;
	if (depth > budget.maxDepth) {
		if (emitDepthIssue) {
			issues.push(
				issue(
					"depth-exceeded",
					path,
					`content tree exceeds maximum depth ${budget.maxDepth}`,
				),
			);
		}
		return false;
	}
	return true;
}

// ---------------------------------------------------------------------------
// Field-level checks
// ---------------------------------------------------------------------------

/** Report a field if it is present but not a plain string. */
function checkStringField(
	record: Record<string, unknown>,
	field: string,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const value = propertyOf(record, field);
	if (value === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/${pointerSegment(field)}`,
				`missing required field '${field}'`,
			),
		);
		return;
	}
	if (typeof value !== "string") {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/${pointerSegment(field)}`,
				`field '${field}' must be a string`,
			),
		);
	}
}

/** Report a field if it is present but not an array. */
function checkArrayField(
	record: Record<string, unknown>,
	field: string,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const value = propertyOf(record, field);
	if (value === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/${pointerSegment(field)}`,
				`missing required field '${field}'`,
			),
		);
		return;
	}
	if (!Array.isArray(value)) {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/${pointerSegment(field)}`,
				`field '${field}' must be an array`,
			),
		);
	}
}

/** Closed set of `location` properties; anything else is unexpected. */
const LOCATION_FIELDS: readonly string[] = [
	"startLine",
	"startColumn",
	"endLine",
	"endColumn",
];

/** Validate the optional `location` field of a node. */
function checkLocation(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const locationValue = propertyOf(record, "location");
	if (locationValue === undefined) {
		return;
	}
	const location = asRecord(locationValue);
	if (location === undefined) {
		issues.push(
			issue(
				"invalid-location",
				`${path}/location`,
				"location must be an object",
			),
		);
		return;
	}
	const coordinateFields = [
		"startLine",
		"startColumn",
		"endLine",
		"endColumn",
	];
	for (const field of coordinateFields) {
		const coordinate = propertyOf(location, field);
		if (
			typeof coordinate !== "number" ||
			!Number.isInteger(coordinate) ||
			coordinate < 1
		) {
			issues.push(
				issue(
					"invalid-location",
					`${path}/location/${field}`,
					`location ${field} must be an integer >= 1`,
				),
			);
		}
	}
	for (const key of Object.keys(location)
		.filter((key) => !LOCATION_FIELDS.includes(key))
		.sort()) {
		issues.push(
			issue(
				"unexpected-property",
				`${path}/location/${pointerSegment(key)}`,
				`unexpected property '${key}' on location`,
			),
		);
	}
	const startLine = propertyOf(location, "startLine");
	const startColumn = propertyOf(location, "startColumn");
	const endLine = propertyOf(location, "endLine");
	const endColumn = propertyOf(location, "endColumn");
	if (
		typeof startLine === "number" &&
		typeof startColumn === "number" &&
		typeof endLine === "number" &&
		typeof endColumn === "number" &&
		(startLine > endLine ||
			(startLine === endLine && startColumn > endColumn))
	) {
		issues.push(
			issue(
				"invalid-location",
				`${path}/location`,
				"location end must not precede location start",
			),
		);
	}
}

/**
 * Fail-closed URL scheme check for link `href` / image `src`. Relative
 * references (no scheme) pass; anything else must use an allowed scheme, so
 * `javascript:`, `data:`, `ftp:`, `blob:`, `file:`, `vbscript:` etc. are
 * rejected.
 */
function checkUrlField(
	record: Record<string, unknown>,
	field: string,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const value = propertyOf(record, field);
	if (value === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/${pointerSegment(field)}`,
				`missing required field '${field}'`,
			),
		);
		return;
	}
	if (typeof value !== "string") {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/${pointerSegment(field)}`,
				`field '${field}' must be a string`,
			),
		);
		return;
	}
	// WHATWG URL parsing strips ASCII tabs/newlines before scheme detection,
	// so `java\nscript:` is a scheme URL in browsers. The shared extractor in
	// `profile/security` strips every whitespace/control character (including
	// interior ones) before matching, so evasion payloads are always seen as
	// the scheme they decode to — or rejected as malformed.
	const scheme = extractUrlScheme(value);
	if (scheme === undefined) {
		return; // relative reference or fragment-only URL
	}
	if (!VALIDATOR_ALLOWED_URL_SCHEMES.includes(`${scheme}:`)) {
		issues.push(
			issue(
				"dangerous-url",
				`${path}/${pointerSegment(field)}`,
				`URL scheme '${scheme}' is not allowed`,
			),
		);
	}
}

/** Basic `codeBlock.language` constraint: nonempty, bounded, conservative charset. */
function checkLanguage(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const language = propertyOf(record, "language");
	if (language === undefined) {
		return;
	}
	if (typeof language !== "string") {
		issues.push(
			issue(
				"invalid-language",
				`${path}/language`,
				"language must be a string",
			),
		);
		return;
	}
	if (!LANGUAGE_PATTERN.test(language)) {
		issues.push(
			issue(
				"invalid-language",
				`${path}/language`,
				`language '${language}' is not a valid language tag`,
			),
		);
	}
}

/** Basic latex constraint for math values: string, bounded length, no control chars. */
function checkLatexValue(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const value = propertyOf(record, "value");
	if (value === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/value`,
				"missing required field 'value'",
			),
		);
		return;
	}
	if (typeof value !== "string") {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/value`,
				"field 'value' must be a string",
			),
		);
		return;
	}
	if (value.length > MAX_LATEX_LENGTH) {
		issues.push(
			issue(
				"invalid-latex",
				`${path}/value`,
				`latex value exceeds ${MAX_LATEX_LENGTH} characters`,
			),
		);
	}
	if (CONTROL_CHARACTER_PATTERN.test(value)) {
		issues.push(
			issue(
				"invalid-latex",
				`${path}/value`,
				"latex value must not contain control characters",
			),
		);
	}
}

// ---------------------------------------------------------------------------
// Nesting checks
// ---------------------------------------------------------------------------

/** Kinds legal in block slots (document children, blockquote/listItem/figure/callout children). */
const BLOCK_SLOT_KINDS: ReadonlySet<string> = new Set([
	"heading",
	"paragraph",
	"blockquote",
	"list",
	"codeBlock",
	"mathBlock",
	"table",
	"figure",
	"media",
	"callout",
	"thematicBreak",
	"unknownBlock",
]);

/** Kinds legal in inline slots (heading/paragraph/emphasis/strong/delete/link children, cells, captions). */
const INLINE_SLOT_KINDS: ReadonlySet<string> = new Set([
	"text",
	"emphasis",
	"strong",
	"delete",
	"subscript",
	"superscript",
	"codeInline",
	"mathInline",
	"link",
	"image",
	"break",
	"footnoteRef",
	"unknownInline",
]);

/** Validate a children array where every element must satisfy a kind predicate. */
function checkChildren(
	children: readonly unknown[],
	childrenPath: string,
	allowedKinds: ReadonlySet<string>,
	issues: ProfileValidationIssue[],
): void {
	for (const [index, child] of children.entries()) {
		const childPath = `${childrenPath}/${index}`;
		const childRecord = asRecord(child);
		if (childRecord === undefined) {
			issues.push(
				issue("invalid-child", childPath, "child must be an object"),
			);
			continue;
		}
		const kind = propertyOf(childRecord, "kind");
		if (typeof kind !== "string" || !isProfileNodeKind(kind)) {
			issues.push(
				issue(
					"invalid-child",
					`${childPath}/kind`,
					"child has an invalid node kind",
				),
			);
			continue;
		}
		if (!allowedKinds.has(kind)) {
			issues.push(
				issue(
					"invalid-child",
					`${childPath}/kind`,
					`node kind '${kind}' is not allowed in this slot`,
				),
			);
		}
	}
}

// ---------------------------------------------------------------------------
// Per-kind validation
// ---------------------------------------------------------------------------

/** Known properties per kind; anything else is an `unexpected-property` issue. */
const KIND_PROPERTIES: Readonly<Record<ProfileNodeKind, readonly string[]>> = {
	text: ["kind", "id", "location", "value", "provenanceRefs"],
	document: ["kind", "id", "location", "children", "provenanceRefs"],
	unknownBlock: [
		"kind",
		"id",
		"location",
		"reason",
		"children",
		"provenanceRefs",
	],
	unknownInline: [
		"kind",
		"id",
		"location",
		"reason",
		"children",
		"provenanceRefs",
	],
	heading: ["kind", "id", "location", "level", "children", "provenanceRefs"],
	paragraph: ["kind", "id", "location", "children", "provenanceRefs"],
	blockquote: ["kind", "id", "location", "children", "provenanceRefs"],
	list: ["kind", "id", "location", "ordered", "start", "items", "provenanceRefs"],
	listItem: ["kind", "id", "location", "children", "checked", "provenanceRefs"],
	codeBlock: [
		"kind",
		"id",
		"location",
		"value",
		"language",
		"provenanceRefs",
	],
	mathBlock: ["kind", "id", "location", "value", "provenanceRefs"],
	table: ["kind", "id", "location", "caption", "rows", "provenanceRefs"],
	figure: ["kind", "id", "location", "children", "caption", "provenanceRefs"],
	media: [
		"kind",
		"id",
		"location",
		"mediaKind",
		"sources",
		"poster",
		"controls",
		"provenanceRefs",
	],
	callout: [
		"kind",
		"id",
		"location",
		"calloutKind",
		"title",
		"fold",
		"children",
		"provenanceRefs",
	],
	thematicBreak: ["kind", "id", "location", "provenanceRefs"],
	emphasis: ["kind", "id", "location", "children", "provenanceRefs"],
	strong: ["kind", "id", "location", "children", "provenanceRefs"],
	delete: ["kind", "id", "location", "children", "provenanceRefs"],
	subscript: ["kind", "id", "location", "children", "provenanceRefs"],
	superscript: ["kind", "id", "location", "children", "provenanceRefs"],
	codeInline: ["kind", "id", "location", "value", "provenanceRefs"],
	mathInline: ["kind", "id", "location", "value", "provenanceRefs"],
	link: [
		"kind",
		"id",
		"location",
		"href",
		"title",
		"children",
		"provenanceRefs",
	],
	image: ["kind", "id", "location", "src", "alt", "title", "provenanceRefs"],
	break: ["kind", "id", "location", "provenanceRefs"],
	footnoteRef: ["kind", "id", "location", "reference", "provenanceRefs"],
};

const CALLOUT_KINDS: ReadonlySet<string> = new Set([
	"note",
	"abstract",
	"summary",
	"tldr",
	"info",
	"todo",
	"tip",
	"hint",
	"important",
	"success",
	"check",
	"done",
	"question",
	"help",
	"faq",
	"warning",
	"caution",
	"attention",
	"failure",
	"fail",
	"missing",
	"danger",
	"error",
	"bug",
	"example",
	"quote",
	"cite",
]);

/** Report unknown extra properties in sorted order (fail closed, never delete). */
function checkUnexpectedProperties(
	record: Record<string, unknown>,
	kind: ProfileNodeKind,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const known = new Set<string>(KIND_PROPERTIES[kind]);
	if (kind === "link") known.add("targetId");
	const extraKeys = Object.keys(record)
		.filter((key) => !known.has(key))
		.sort();
	for (const key of extraKeys) {
		issues.push(
			issue(
				"unexpected-property",
				`${path}/${pointerSegment(key)}`,
				`unexpected property '${key}' on '${kind}' node`,
			),
		);
	}
}

/** Validate one node object (already narrowed to a record with a valid kind). */
function validateNodeByKind(
	record: Record<string, unknown>,
	kind: ProfileNodeKind,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	switch (kind) {
		case "text":
			checkStringField(record, "value", path, issues);
			break;
		case "document":
		case "unknownBlock":
		case "unknownInline": {
			if (kind !== "document") {
				checkStringField(record, "reason", path, issues);
			}
			const children = propertyOf(record, "children");
			if (children === undefined) {
				issues.push(
					issue(
						"missing-field",
						`${path}/children`,
						"missing required field 'children'",
					),
				);
			} else if (Array.isArray(children)) {
				if (kind === "document") {
					checkChildren(
						children,
						`${path}/children`,
						BLOCK_SLOT_KINDS,
						issues,
					);
				} else {
					// Unknown degradation nodes keep the widest union by contract.
					checkChildren(
						children,
						`${path}/children`,
						ALL_NODE_KINDS,
						issues,
					);
				}
			} else {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/children`,
						"field 'children' must be an array",
					),
				);
			}
			break;
		}
		case "heading": {
			const level = propertyOf(record, "level");
			if (
				typeof level !== "number" ||
				!Number.isInteger(level) ||
				level < 1 ||
				level > 6
			) {
				issues.push(
					issue(
						"invalid-heading-level",
						`${path}/level`,
						"heading level must be an integer 1-6",
					),
				);
			}
			validateInlineChildren(record, path, issues);
			break;
		}
		case "paragraph":
		case "emphasis":
		case "strong":
		case "delete":
		case "subscript":
		case "superscript":
		case "link":
			if (kind === "link") {
				checkUrlField(record, "href", path, issues);
				checkOptionalString(record, "title", path, issues);

				const target = propertyOf(record, "targetId");
				if (target !== undefined && (typeof target !== 'string' || !isValidNodeId(target))) {
					issues.push(issue('invalid-field-type', `${path}/targetId`, 'targetId must be a canonical node id'));
				}
			}
			validateInlineChildren(record, path, issues);
			break;
		case "blockquote":
		case "listItem":
		case "callout": {
			if (kind === 'listItem') {
				const checked = propertyOf(record, 'checked');
				if (checked !== undefined && typeof checked !== 'boolean') issues.push(issue('invalid-field-type', `${path}/checked`, 'checked must be boolean'));
			}
			if (kind === "callout") {
				const calloutKind = propertyOf(record, "calloutKind");
				if (
					typeof calloutKind !== "string" ||
					!CALLOUT_KINDS.has(calloutKind)
				) {
					issues.push(
						issue(
							"invalid-callout-kind",
							`${path}/calloutKind`,
							"calloutKind must be a member of the closed callout kind set",
						),
					);
				}
				const title = propertyOf(record, "title");
				if (
					title !== undefined &&
					(typeof title !== "string" || title.trim() === "")
				) {
					issues.push(
						issue(
							"invalid-callout-title",
							`${path}/title`,
							"callout title must be a non-empty string",
						),
					);
				}
				const fold = propertyOf(record, "fold");
				if (fold !== undefined && fold !== "-" && fold !== "+") {
					issues.push(
						issue(
							"invalid-callout-fold",
							`${path}/fold`,
							"callout fold must be '-' or '+'",
						),
					);
				}
			}
			validateBlockChildren(record, path, issues);
			break;
		}
		case "list": {
			const ordered = propertyOf(record, "ordered");
			if (typeof ordered !== "boolean") {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/ordered`,
						"field 'ordered' must be a boolean",
					),
				);
			}
			const start = propertyOf(record, "start");
			if (start !== undefined && (ordered !== true || typeof start !== "number" || !Number.isInteger(start) || start < 0 || start > 999_999_999)) {
				issues.push(issue("invalid-field-type", `${path}/start`, "ordered-list start must be an integer between 0 and 999999999"));
			}
			const items = propertyOf(record, "items");
			if (items === undefined) {
				issues.push(
					issue(
						"missing-field",
						`${path}/items`,
						"missing required field 'items'",
					),
				);
			} else if (Array.isArray(items)) {
				checkChildren(items, `${path}/items`, LIST_ITEM_KINDS, issues);
			} else {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/items`,
						"field 'items' must be an array",
					),
				);
			}
			break;
		}
		case "codeBlock":
			checkStringField(record, "value", path, issues);
			checkLanguage(record, path, issues);
			break;
		case "mathBlock":
		case "mathInline":
			checkLatexValue(record, path, issues);
			break;
		case "codeInline":
			checkStringField(record, "value", path, issues);
			break;
		case "table": {
			checkArrayField(record, 'rows', path, issues);
			const caption = propertyOf(record, 'caption');
			if (caption !== undefined) {
				if (Array.isArray(caption)) checkChildren(caption, `${path}/caption`, INLINE_SLOT_KINDS, issues);
				else issues.push(issue('invalid-field-type', `${path}/caption`, 'caption must be inline content'));
			}
			const rows = propertyOf(record, 'rows');
			let slots = 0;
			if (Array.isArray(rows)) for (const [index, value] of rows.entries()) {
				const rowPath = `${path}/rows/${index}`;
				const row = asRecord(value);
				if (row === undefined) { issues.push(issue('invalid-field-type', rowPath, 'table row must be an object')); continue; }
				checkClosedProperties(row, ['section', 'cells'], rowPath, 'table row', issues);
				const section = propertyOf(row, 'section');
				if (section !== undefined && section !== 'head' && section !== 'body' && section !== 'foot') issues.push(issue('invalid-field-type', `${rowPath}/section`, 'unknown table section'));
				checkArrayField(row, 'cells', rowPath, issues);
				const cells = propertyOf(row, 'cells');
				if (Array.isArray(cells)) for (const [cellIndex, cell] of cells.entries()) {
					validateTableCell(cell, `${rowPath}/cells/${cellIndex}`, issues);
					const data = asRecord(cell);
					const rowSpan = data === undefined ? 1 : propertyOf(data, 'rowSpan') ?? 1;
					const colSpan = data === undefined ? 1 : propertyOf(data, 'colSpan') ?? 1;
					if (typeof rowSpan === 'number' && typeof colSpan === 'number') slots += rowSpan * colSpan;
				}
			}
			if (slots > 1_000_000) issues.push(issue('node-count-exceeded', path, 'table spans exceed one million logical cells'));
			break;
		}
		case "figure": {
			validateBlockChildren(record, path, issues);
			const caption = propertyOf(record, "caption");
			if (caption !== undefined) {
				if (Array.isArray(caption)) {
					checkChildren(
						caption,
						`${path}/caption`,
						INLINE_SLOT_KINDS,
						issues,
					);
				} else {
					issues.push(
						issue(
							"invalid-field-type",
							`${path}/caption`,
							"field 'caption' must be an array",
						),
					);
				}
			}
			break;
		}
		case "image":
			checkUrlField(record, "src", path, issues);
			checkOptionalString(record, "alt", path, issues);
			checkOptionalString(record, "title", path, issues);
			break;
		case "media": {
			const mediaKind = propertyOf(record, "mediaKind");
			if (mediaKind !== "video") {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/mediaKind`,
						"field 'mediaKind' must be the closed value 'video'",
					),
				);
			}
			const sources = propertyOf(record, "sources");
			if (!Array.isArray(sources) || sources.length === 0) {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/sources`,
						"field 'sources' must be a non-empty array of media source objects",
					),
				);
			} else {
				for (const [index, source] of sources.entries()) {
					const sourcePath = `${path}/sources/${index}`;
					const sourceRecord = asRecord(source);
					if (sourceRecord === undefined) {
						issues.push(
							issue(
								"invalid-field-type",
								sourcePath,
								"media source must be an object",
							),
						);
						continue;
					}
					checkClosedProperties(
						sourceRecord,
						["src", "type"],
						sourcePath,
						"a media source",
						issues,
					);
					checkUrlField(sourceRecord, "src", sourcePath, issues);
					checkOptionalString(sourceRecord, "type", sourcePath, issues);
				}
			}
			const poster = propertyOf(record, "poster");
			if (poster !== undefined) {
				if (typeof poster === "string") {
					checkUrlField(record, "poster", path, issues);
				} else {
					issues.push(
						issue(
							"invalid-field-type",
							`${path}/poster`,
							"field 'poster' must be a string",
						),
					);
				}
			}
			const controls = propertyOf(record, "controls");
			if (typeof controls !== "boolean") {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/controls`,
						"field 'controls' must be a boolean",
					),
				);
			}
			break;
		}
		case "footnoteRef": {
			const reference = propertyOf(record, "reference");
			if (reference === undefined) {
				issues.push(
					issue(
						"missing-field",
						`${path}/reference`,
						"missing required field 'reference'",
					),
				);
			} else if (
				typeof reference !== "string" ||
				reference.length === 0
			) {
				issues.push(
					issue(
						"invalid-footnote-reference",
						`${path}/reference`,
						"footnote reference must be a nonempty string",
					),
				);
			}
			break;
		}
		case "thematicBreak":
		case "break":
			break;
	}
}

const LIST_ITEM_KINDS: ReadonlySet<string> = new Set(["listItem"]);
const ALL_NODE_KINDS: ReadonlySet<string> = new Set<string>([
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
	"media",
	"callout",
	"thematicBreak",
	"emphasis",
	"strong",
	"delete",
	"subscript",
	"superscript",
	"codeInline",
	"mathInline",
	"link",
	"image",
	"break",
	"footnoteRef",
]);

/** Validate the optional `provenanceRefs` field of a node or claim (RFC-3302 Story B). */
function checkProvenanceRefs(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): boolean {
	const refs = propertyOf(record, "provenanceRefs");
	if (refs === undefined) {
		return false;
	}
	if (Array.isArray(refs)) {
		for (const [index, ref] of refs.entries()) {
			if (typeof ref !== "string" || !isValidProvenanceId(ref)) {
				issues.push(
					issue(
						"invalid-provenance-ref",
						`${path}/provenanceRefs/${index}`,
						`provenance ref must be a canonical provenance id (prov1_<16 hex digits), got '${String(ref)}'`,
					),
				);
			}
		}
		return true;
	}
	issues.push(
		issue(
			"invalid-field-type",
			`${path}/provenanceRefs`,
			"field 'provenanceRefs' must be an array of provenance ids",
		),
	);
	return false;
}

/** Report an optional field that must be a string when present. */
function checkOptionalString(
	record: Record<string, unknown>,
	field: string,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const value = propertyOf(record, field);
	if (value !== undefined && typeof value !== "string") {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/${pointerSegment(field)}`,
				`field '${field}' must be a string`,
			),
		);
	}
}

/** Validate an inline children slot (array presence + per-child kind checks). */
function validateInlineChildren(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const children = propertyOf(record, "children");
	if (children === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/children`,
				"missing required field 'children'",
			),
		);
	} else if (Array.isArray(children)) {
		checkChildren(children, `${path}/children`, INLINE_SLOT_KINDS, issues);
	} else {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/children`,
				"field 'children' must be an array",
			),
		);
	}
}

/** Validate a block children slot. */
function validateBlockChildren(
	record: Record<string, unknown>,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const children = propertyOf(record, "children");
	if (children === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${path}/children`,
				"missing required field 'children'",
			),
		);
	} else if (Array.isArray(children)) {
		checkChildren(children, `${path}/children`, BLOCK_SLOT_KINDS, issues);
	} else {
		issues.push(
			issue(
				"invalid-field-type",
				`${path}/children`,
				"field 'children' must be an array",
			),
		);
	}
}

/** Validate only semantic cell fields; contents use normal block validation. */
function validateTableCell(cell: unknown, path: string, issues: ProfileValidationIssue[]): void {
	const record = asRecord(cell);
	if (record === undefined) { issues.push(issue('invalid-field-type', path, 'table cell must be an object')); return; }
	checkClosedProperties(record, ['header', 'rowSpan', 'colSpan', 'children'], path, 'table cell', issues);
	if (typeof propertyOf(record, 'header') !== 'boolean') issues.push(issue('invalid-field-type', `${path}/header`, 'header must be boolean'));
	for (const key of ['rowSpan', 'colSpan']) {
		const span = propertyOf(record, key);
		if (span !== undefined && (typeof span !== 'number' || !Number.isInteger(span) || span < 1 || span > 1000)) issues.push(issue('invalid-field-type', `${path}/${key}`, 'span must be an integer from 1 through 1000'));
	}
	validateBlockChildren(record, path, issues);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Validate one untrusted value as an RFC-3101 `ProfileNode`.
 *
 * Returns a frozen list of issues in deterministic traversal order
 * (`id` → `location` → kind-specific fields in declaration order →
 * children, depth-first, index order). An empty list means the value
 * satisfies the RFC-3101 Story A structural contract. Fail closed: no field
 * is ever removed or repaired.
 */
export function validateProfileNode(
	input: unknown,
	limits?: ProfileValidationLimits,
): readonly ProfileValidationIssue[] {
	const issues: ProfileValidationIssue[] = [];
	validateNode(input, "$", issues, 0, createBudget(limits));
	return Object.freeze(issues);
}

/** Closed set of top-level `DocumentProfile` properties (schema version is Story C). */
const PROFILE_FIELDS: readonly string[] = [
	"schemaVersion",
	"metadata",
	"sourceUrl",
	"content",
	"resources",
	"diagnostics",
	"provenance",
	// RFC-5102 Story C: optional footnote definitions collection. Its shape
	// and reference binding are checked by the global invariants pass
	// (duplicate ids, dangling `footnoteRef` references) whenever present;
	// the legacy markdown renderer resolves references against it.
	"footnotes",
];

/** Closed set of `DocumentMetadata` properties. */
const METADATA_FIELDS: readonly string[] = ["claims"];

/** Closed set of `MetadataClaim` properties. */
const CLAIM_FIELDS: readonly string[] = [
	"key",
	"value",
	"source",
	"confidence",
	"provenanceRefs",
];

/** Closed set of footnote-definition properties (RFC-5102 Story C). */
const FOOTNOTE_FIELDS: readonly string[] = ["id", "label", "content"];

/** Closed projection fields accepted in the top-level provenance registry. */
const PROVENANCE_ENTRY_FIELDS: readonly string[] = [
	"id",
	"kind",
	"source",
	"stage",
	"status",
	"ruleId",
	"handlerId",
	"selector",
	"location",
	"evidence",
];

/** Report closed-set violations on an already-narrowed record, in sorted order. */
function checkClosedProperties(
	record: Record<string, unknown>,
	allowed: readonly string[],
	path: string,
	what: string,
	issues: ProfileValidationIssue[],
): void {
	const known = new Set<string>(allowed);
	for (const key of Object.keys(record)
		.filter((key) => !known.has(key))
		.sort()) {
		issues.push(
			issue(
				"unexpected-property",
				`${path}/${pointerSegment(key)}`,
				`unexpected property '${key}' on ${what}`,
			),
		);
	}
}

/**
 * Validate one untrusted value as an RFC-3102 `DocumentProfile`.
 *
 * Checks the profile object shape (`metadata.claims`, `content`,
 * `resources`/`diagnostics`/`provenance` arrays), requires `content` to be a
 * valid `document` root node, and reuses {@link validateProfileNode} for the
 * content tree. Returns a frozen, deterministic issue list. RFC-6201:
 * `schemaVersion` is required — a missing version fails closed with
 * `missing-field` at `/schemaVersion`.
 */
export function validateDocumentProfile(
	input: unknown,
	limits?: ProfileValidationLimits,
): readonly ProfileValidationIssue[] {
	const issues: ProfileValidationIssue[] = [];
	const budget = createBudget(limits);
	const profile = asRecord(input);
	if (profile === undefined) {
		issues.push(
			issue("not-an-object", "$", "document profile must be an object"),
		);
		return Object.freeze(issues);
	}

	// RFC-6201 schema version contract: `schemaVersion` is required — an
	// absent version fails closed with `missing-field` at the stable path
	// `/schemaVersion`; a present but invalid or unsupported version fails
	// with its stable code at the same path. RFC-6101 Story D deleted the
	// RFC-5303 runtime compatibility gate; accepted persisted schemas are
	// explicitly checked here and upgraded at the input boundary.
	const schemaVersion = propertyOf(profile, "schemaVersion");
	if (schemaVersion === undefined) {
		issues.push(
			issue(
				"missing-field",
				"/schemaVersion",
				"missing required field 'schemaVersion'",
			),
		);
	} else {
		const compatibility = checkProfileSchemaVersion(schemaVersion);
		if (!compatibility.compatible && compatibility.issue !== undefined) {
			issues.push(compatibility.issue);
		}
	}

	// unknown top-level properties
	checkClosedProperties(
		profile,
		PROFILE_FIELDS,
		"",
		"document profile",
		issues,
	);

	// metadata
	const metadataValue = propertyOf(profile, "metadata");
	if (metadataValue === undefined) {
		issues.push(
			issue(
				"missing-field",
				"/metadata",
				"missing required field 'metadata'",
			),
		);
	} else {
		const metadata = asRecord(metadataValue);
		if (metadata === undefined) {
			issues.push(
				issue(
					"invalid-field-type",
					"/metadata",
					"metadata must be an object",
				),
			);
		} else {
			checkClosedProperties(
				metadata,
				METADATA_FIELDS,
				"/metadata",
				"metadata",
				issues,
			);
			const claims = propertyOf(metadata, "claims");
			if (claims === undefined) {
				issues.push(
					issue(
						"missing-field",
						"/metadata/claims",
						"missing required field 'claims'",
					),
				);
			} else if (!Array.isArray(claims)) {
				issues.push(
					issue(
						"invalid-field-type",
						"/metadata/claims",
						"field 'claims' must be an array",
					),
				);
			} else {
				validateClaims(claims, issues);
			}
		}
	}

	const sourceUrl = propertyOf(profile, 'sourceUrl');
	if (sourceUrl !== undefined) {
		checkUrlField(profile, 'sourceUrl', '', issues);
		if (typeof sourceUrl === 'string' && !/^https?:\/\/[^/\s?#]+(?:[/?#][^\s]*)?$/i.test(sourceUrl)) issues.push(issue('invalid-field-type', '/sourceUrl', 'sourceUrl must be an absolute HTTP(S) URL'));
	}

	// content must be a valid document-root node
	const content = propertyOf(profile, "content");
	const contentRecord = asRecord(content);
	if (contentRecord === undefined) {
		issues.push(
			issue(
				"invalid-field-type",
				"/content",
				"content must be a document node object",
			),
		);
	} else {
		const kind = propertyOf(contentRecord, "kind");
		if (kind !== "document") {
			issues.push(
				issue(
					"invalid-kind",
					"/content/kind",
					"content root must have kind 'document'",
				),
			);
		} else {
			validateNode(contentRecord, "/content", issues, 0, budget);
		}
	}

	// reserved collections must at least be arrays
	for (const field of ["resources", "diagnostics", "provenance"]) {
		const value = propertyOf(profile, field);
		if (value === undefined) continue;
		if (!Array.isArray(value)) {
			issues.push(
				issue(
					"invalid-field-type",
					`/${field}`,
					`field '${field}' must be an array`,
				),
			);
		}
	}
	for (const field of ['resources', 'diagnostics']) {
		const value = propertyOf(profile, field);
		if (Array.isArray(value) && value.length > 0) issues.push(issue('invalid-field-type', `/${field}`, 'reserved placeholders must be empty'));
	}
	const provenance = propertyOf(profile, "provenance");
	if (Array.isArray(provenance)) {
		for (const [index, entry] of provenance.entries()) {
			const entryRecord = asRecord(entry);
			if (entryRecord !== undefined) {
				checkClosedProperties(
					entryRecord,
					PROVENANCE_ENTRY_FIELDS,
					`/provenance/${index}`,
					"provenance entry",
					issues,
				);
			}
		}
	}

	// RFC-5102 Story C: the optional footnote definitions collection gets
	// the same fail-closed structural treatment as the content tree — closed
	// property set, canonical `fn<n>` ids, injection-safe labels (no `]` or
	// line breaks, which would break the `[^key]: content` markdown surface)
	// and fully validated content nodes — so a malformed definition can never
	// reach an exporter renderer.
	const footnotesCollection = propertyOf(profile, "footnotes");
	if (footnotesCollection !== undefined) {
		if (!Array.isArray(footnotesCollection)) {
			issues.push(
				issue(
					"invalid-field-type",
					"/footnotes",
					"field 'footnotes' must be an array",
				),
			);
		} else {
			validateFootnoteDefinitions(footnotesCollection, issues, budget);
		}
	}

	// Story B: global duplicate-id / dangling-reference / depth checks run
	// after the structural pass so structural issues always come first.
	collectProfileGlobalInvariants(profile, { footnoteDefinitionIds: [] }, issues, budget, false);

	return Object.freeze(issues);
}

/**
 * RFC-5102 Story C: validate the optional `footnotes` collection entries.
 * Each definition gets the same fail-closed treatment as a content node:
 * closed property set, required canonical `fn<n>` id, optional label that
 * must be an injection-free single-line marker (no `]` or line breaks, the
 * characters that would break a `[^key]` markdown marker), and a required
 * `content` array whose children are fully validated as profile nodes.
 */
function validateFootnoteDefinitions(
	footnotes: readonly unknown[],
	issues: ProfileValidationIssue[],
	budget: TraversalBudget,
): void {
	for (const [index, entry] of footnotes.entries()) {
		const path = `/footnotes/${index}`;
		const record = asRecord(entry);
		if (record === undefined) {
			issues.push(
				issue(
					"invalid-field-type",
					path,
					"footnote definition must be an object",
				),
			);
			continue;
		}
		checkClosedProperties(
			record,
			FOOTNOTE_FIELDS,
			path,
			"footnote definition",
			issues,
		);
		const id = propertyOf(record, "id");
		if (id === undefined) {
			issues.push(
				issue("missing-field", `${path}/id`, "missing required field 'id'"),
			);
		} else if (typeof id !== "string" || !isValidFootnoteId(id)) {
			issues.push(
				issue(
					"invalid-footnote-id",
					`${path}/id`,
					`footnote definition id must match fn<positive integer>, got '${String(id)}'`,
				),
			);
		}
		const label = propertyOf(record, "label");
		if (label !== undefined) {
			if (typeof label !== "string") {
				issues.push(
					issue(
						"invalid-field-type",
						`${path}/label`,
						"field 'label' must be a string",
					),
				);
			} else if (label.includes("]") || label.includes("\n") || label.includes("\r")) {
				issues.push(
					issue(
						"invalid-footnote-label",
						`${path}/label`,
						"footnote label must not contain ']' or line breaks",
					),
				);
			}
		}
		const content = propertyOf(record, "content");
		if (content === undefined) {
			issues.push(
				issue(
					"missing-field",
					`${path}/content`,
					"missing required field 'content'",
				),
			);
		} else if (!Array.isArray(content)) {
			issues.push(
				issue(
					"invalid-field-type",
					`${path}/content`,
					"field 'content' must be an array",
				),
			);
		} else {
			for (const [childIndex, child] of content.entries()) {
				validateNode(
					child,
					`${path}/content/${childIndex}`,
					issues,
					0,
					budget,
				);
			}
		}
	}
}

/** Validate metadata claim objects. */
function validateClaims(
	claims: readonly unknown[],
	issues: ProfileValidationIssue[],
): void {
	const knownKeys = new Set<string>([
		"title",
		"description",
		"author",
		"published",
		"language",
		"site",
		"image",
	]);
	for (const [index, claimValue] of claims.entries()) {
		const claimPath = `/metadata/claims/${index}`;
		const claim = asRecord(claimValue);
		if (claim === undefined) {
			issues.push(
				issue(
					"invalid-field-type",
					claimPath,
					"metadata claim must be an object",
				),
			);
			continue;
		}
		checkClosedProperties(
			claim,
			CLAIM_FIELDS,
			claimPath,
			"metadata claim",
			issues,
		);
		const key = propertyOf(claim, "key");
		if (typeof key !== "string" || !knownKeys.has(key)) {
			issues.push(
				issue(
					"invalid-metadata-key",
					`${claimPath}/key`,
					"metadata claim key is outside the closed set",
				),
			);
		}
		const value = propertyOf(claim, "value");
		if (value !== null && typeof value !== "string") {
			issues.push(
				issue(
					"invalid-field-type",
					`${claimPath}/value`,
					"metadata claim value must be a string or null",
				),
			);
		}
		const source = propertyOf(claim, "source");
		if (typeof source !== "string") {
			issues.push(
				issue(
					"invalid-field-type",
					`${claimPath}/source`,
					"metadata claim source must be a string",
				),
			);
		}
		// RFC-3302 Story B: a claim may cite stable provenance entry ids
		// instead of a numeric confidence, never both — the provenance model
		// deliberately cannot represent a numeric confidence. So `confidence`
		// is required exactly when the claim carries no `provenanceRefs`.
		const hasProvenanceRefs = checkProvenanceRefs(claim, claimPath, issues);
		const confidence = propertyOf(claim, "confidence");
		const confidenceValid =
			typeof confidence === "number" &&
			Number.isFinite(confidence) &&
			confidence >= 0 &&
			confidence <= 1;
		if (!hasProvenanceRefs && !confidenceValid) {
			issues.push(
				issue(
					"invalid-metadata-confidence",
					`${claimPath}/confidence`,
					"confidence must be a number in [0, 1]",
				),
			);
		}
		if (hasProvenanceRefs && confidence !== undefined) {
			issues.push(
				issue(
					"provenance-confidence-conflict",
					`${claimPath}/confidence`,
					"metadata claim must not mix numeric confidence with provenanceRefs",
				),
			);
		}
	}
}

/** Validate one node object at `path`, recursing into children deterministically. */
function validateNode(
	input: unknown,
	path: string,
	issues: ProfileValidationIssue[],
	depth: number,
	budget: TraversalBudget,
): void {
	if (!withinBudget(budget, depth, path, true, issues)) {
		return;
	}
	const record = asRecord(input);
	if (record === undefined) {
		issues.push(
			issue("not-an-object", path, "profile node must be an object"),
		);
		return;
	}

	// id (required, canonical NodeId format)
	const id = propertyOf(record, "id");
	if (id === undefined) {
		issues.push(
			issue("missing-field", `${path}/id`, "missing required field 'id'"),
		);
	} else if (typeof id !== "string" || !isValidNodeId(id)) {
		issues.push(
			issue(
				"invalid-node-id",
				`${path}/id`,
				`id must match n<positive integer>, got '${String(id)}'`,
			),
		);
	}

	// location (optional)
	checkLocation(record, path, issues);

	// provenanceRefs (optional, RFC-3302 Story B; format only — registry
	// consistency is a global invariant checked against the profile's
	// provenance collection)
	checkProvenanceRefs(record, path, issues);

	// kind (required, closed set)
	const kind = propertyOf(record, "kind");
	if (typeof kind !== "string" || !isProfileNodeKind(kind)) {
		issues.push(
			issue(
				"invalid-kind",
				`${path}/kind`,
				`unknown profile node kind '${String(kind)}'`,
			),
		);
		return;
	}

	// extra properties beyond the kind's contract
	checkUnexpectedProperties(record, kind, path, issues);

	// kind-specific fields
	validateNodeByKind(record, kind, path, issues);

	// recurse into children/items/caption/tables in field declaration order
	switch (kind) {
		case "document":
		case "unknownBlock":
		case "unknownInline":
		case "heading":
		case "paragraph":
		case "blockquote":
		case "listItem":
		case "callout":
		case "emphasis":
		case "strong":
		case "delete":
		case "subscript":
		case "superscript":
		case "link":
			recurseChildren(record, "children", path, issues, depth, budget);
			break;
		case "list":
			recurseChildren(record, "items", path, issues, depth, budget);
			break;
		case "figure":
			recurseChildren(record, "children", path, issues, depth, budget);
			recurseChildren(record, "caption", path, issues, depth, budget);
			break;
		case "table": {
			recurseChildren(record, 'caption', path, issues, depth, budget);
			for (const [cell, cellPath] of tableCells(record, path)) recurseChildren(cell, 'children', cellPath, issues, depth, budget);
			break;
		}
		default:
			break;
	}
}

/** Recurse into an array-of-nodes field (skips non-arrays; already reported). */
function recurseChildren(
	record: Record<string, unknown>,
	field: string,
	path: string,
	issues: ProfileValidationIssue[],
	depth: number,
	budget: TraversalBudget,
): void {
	const children = propertyOf(record, field);
	if (!Array.isArray(children)) {
		return;
	}
	for (const [index, child] of children.entries()) {
		validateNode(
			child,
			`${path}/${pointerSegment(field)}/${index}`,
			issues,
			depth + 1,
			budget,
		);
	}
}

/** Enumerate finite structural records without treating rows/cells as nodes. */
function* tableCells(record: Record<string, unknown>, path: string): Generator<readonly [Record<string, unknown>, string]> {
	const rows = propertyOf(record, 'rows');
	if (!Array.isArray(rows)) return;
	for (const [rowIndex, value] of rows.entries()) {
		const row = asRecord(value);
		const cells = row === undefined ? undefined : propertyOf(row, 'cells');
		if (!Array.isArray(cells)) continue;
		for (const [cellIndex, value] of cells.entries()) {
			const cell = asRecord(value);
			if (cell !== undefined) yield [cell, `${path}/rows/${rowIndex}/cells/${cellIndex}`];
		}
	}
}

// ---------------------------------------------------------------------------
// Story B — global invariants (duplicate ids, dangling references, depth)
// ---------------------------------------------------------------------------

/**
 * Optional context for {@link validateProfileGlobalInvariants}.
 *
 * Footnote definitions may live outside the profile object itself (e.g. in an
 * RFC-3102 `ReferenceIndex` built alongside it); pass their ids here so
 * `footnoteRef` references inside the content tree can be checked for
 * dangling-ness. When omitted (or when the profile carries its own
 * `footnotes` collection), the available definition ids are used.
 */
export interface ProfileGlobalContext {
	/** Canonical footnote definition ids (e.g. `fn1`, `fn2`). */
	readonly footnoteDefinitionIds?: readonly string[];
}

/** Collect the string `id` of a collection entry, if present and a string. */
function collectionEntryId(
	entry: unknown,
	entryPath: string,
	what: string,
	issues: ProfileValidationIssue[],
): string | undefined {
	const record = asRecord(entry);
	if (record === undefined) {
		issues.push(
			issue("invalid-field-type", entryPath, `${what} must be an object`),
		);
		return undefined;
	}
	const id = propertyOf(record, "id");
	if (id === undefined) {
		issues.push(
			issue(
				"missing-field",
				`${entryPath}/id`,
				`missing required field 'id' on ${what}`,
			),
		);
		return undefined;
	}
	if (typeof id !== "string") {
		issues.push(
			issue(
				"invalid-field-type",
				`${entryPath}/id`,
				`field 'id' on ${what} must be a string`,
			),
		);
		return undefined;
	}
	return id;
}

/** Read an optional array field; report non-array shapes once and skip. */
function optionalArray(
	record: Record<string, unknown>,
	field: string,
	issues: ProfileValidationIssue[],
): readonly unknown[] | undefined {
	const value = propertyOf(record, field);
	if (value === undefined) {
		return undefined;
	}
	if (!Array.isArray(value)) {
		issues.push(
			issue(
				"invalid-field-type",
				`/${pointerSegment(field)}`,
				`field '${field}' must be an array`,
			),
		);
		return undefined;
	}
	return value;
}

/**
 * Validate cross-cutting invariants of an RFC-3102 `DocumentProfile` that
 * per-node (Story A) checks cannot see:
 *
 * 1. **Duplicate NodeIds** — the same `n<positive integer>` id used by two
 *    nodes in the content tree (reported at every later occurrence).
 * 2. **Duplicate collection ids** — repeated `id` values inside `resources`,
 *    `footnotes`, and `provenance`.
 * 3. **Dangling references** — `footnoteRef.reference` values in the content
 *    tree and `references[].definitionId` values that resolve to no known
 *    footnote definition; `references[].nodeId` values that resolve to no
 *    node in the content tree.
 * 4. **Depth/cycle guard** — content deeper than the configured `maxDepth`
 *    (default {@link DEFAULT_MAX_NODE_DEPTH}, which also covers cyclic
 *    children chains) is reported, never traversed.
 *
 * Issues use stable codes and JSON Pointer paths and are emitted in
 * deterministic order: content tree (depth-first, declaration order), then
 * `resources`, `footnotes`, `references`, `provenance`. Structural per-node
 * and per-field issues remain Story A's job; malformed shapes are reported
 * once at the collection level and skipped. Fail closed: nothing is removed,
 * repaired or coerced.
 */
export function validateProfileGlobalInvariants(
	input: unknown,
	context?: ProfileGlobalContext,
	limits?: ProfileValidationLimits,
): readonly ProfileValidationIssue[] {
	const issues: ProfileValidationIssue[] = [];
	const profile = asRecord(input);
	if (profile === undefined) {
		issues.push(
			issue("not-an-object", "$", "document profile must be an object"),
		);
		return Object.freeze(issues);
	}
	collectProfileGlobalInvariants(
		profile,
		context,
		issues,
		createBudget(limits),
	);
	return Object.freeze(issues);
}

/**
 * Append all Story B global-invariant issues for an already-narrowed profile
 * record to `issues`, in the deterministic order documented above. Shared by
 * {@link validateProfileGlobalInvariants} and
 * {@link validateDocumentProfile} (which runs it after the Story A structural
 * pass, so structural issues always come first in the combined list).
 */
function collectProfileGlobalInvariants(
	profile: Record<string, unknown>,
	context: ProfileGlobalContext | undefined,
	issues: ProfileValidationIssue[],
	budget: TraversalBudget,
	emitDepthIssue = true,
): void {
	// Known footnote definition ids: profile `footnotes` first, then context.
	const definitionIds = new Set<string>();
	const footnotes = optionalArray(profile, "footnotes", issues);
	if (footnotes !== undefined) {
		for (const [index, entry] of footnotes.entries()) {
			const id = collectionEntryId(
				entry,
				`/footnotes/${index}`,
				"footnote definition",
				issues,
			);
			if (id !== undefined) {
				definitionIds.add(id);
			}
		}
	}
	for (const id of context?.footnoteDefinitionIds ?? []) {
		definitionIds.add(id);
	}
	// An explicitly supplied footnote collection (including an empty one) is
	// authoritative: references must resolve against it. With neither a local
	// collection nor an external context, definitions may live outside this
	// profile and the standalone helper cannot infer dangling-ness.
	const checkDanglingFootnotes =
		footnotes !== undefined || context?.footnoteDefinitionIds !== undefined;

	// RFC-3302 Story B: the profile's top-level provenance registry. Ids are
	// collected up front (silently; shape issues for the collection itself
	// are reported by the structural pass) so node and claim refs can be
	// checked for dangling-ness during the walks below. A missing or malformed
	// registry is treated as empty whenever refs are present, so validation is
	// fail-closed while legacy profiles with no refs remain compatible.
	const provenanceCollection = optionalArray(profile, "provenance", issues);
	const provenanceIds = new Set<string>();
	if (provenanceCollection !== undefined) {
		for (const entry of provenanceCollection) {
			const record = asRecord(entry);
			if (record === undefined) {
				continue; // already reported by the structural pass
			}
			const id = propertyOf(record, "id");
			if (typeof id === "string") {
				provenanceIds.add(id);
			}
		}
	}
	// A profile carrying refs but no usable registry must fail closed. A
	// profile with neither refs nor registry remains compatible with legacy
	// callers because there is nothing to resolve.
	const checkDanglingProvenance = true;

	// Content walk: duplicate NodeIds + dangling footnoteRefs, depth-bounded.
	const content = propertyOf(profile, "content");
	const nodeIds = new Set<string>();
	const seenNodePaths = new Map<string, string>();
	const reportedDuplicateIds = new Set<string>();
	if (asRecord(content) !== undefined) {
		collectContentInvariants(
			content,
			"/content",
			0,
			nodeIds,
			seenNodePaths,
			reportedDuplicateIds,
			checkDanglingFootnotes ? definitionIds : undefined,
			checkDanglingProvenance ? provenanceIds : undefined,
			budget,
			emitDepthIssue,
			issues,
		);
	}

	// RFC-5102 Story C: footnote-definition content trees join the same
	// global node-id namespace and depth guard as the content tree (a shape
	// that passes the structural pass is walked; malformed entries were
	// already reported there and contribute nothing). Entries without a
	// `content` array — the legacy `footnotes: [{ id }]` shape used by
	// standalone global-invariant callers — simply contribute no nodes.
	if (footnotes !== undefined) {
		for (const [index, entry] of footnotes.entries()) {
			const entryRecord = asRecord(entry);
			const entryContent =
				entryRecord === undefined ? undefined : propertyOf(entryRecord, "content");
			if (!Array.isArray(entryContent)) {
				continue;
			}
			for (const [childIndex, child] of entryContent.entries()) {
				collectContentInvariants(
					child,
					`/footnotes/${index}/content/${childIndex}`,
					0,
					nodeIds,
					seenNodePaths,
					reportedDuplicateIds,
					checkDanglingFootnotes ? definitionIds : undefined,
					checkDanglingProvenance ? provenanceIds : undefined,
					budget,
					emitDepthIssue,
					issues,
				);
			}
		}
	}

	const version = asRecord(propertyOf(profile, 'schemaVersion'));
	const minor = version === undefined ? undefined : propertyOf(version, 'minor');
	const major = version === undefined ? undefined : propertyOf(version, 'major');
	if (major === 1 && typeof minor === 'number' && minor < 2) for (const path of budget.versionedFields) issues.push(issue('invalid-field-type', path, 'task state requires schema 1.2 or later'));
	for (const { target, href, path } of budget.internalLinks) {
		if (typeof target === 'string') {
			if (!nodeIds.has(target)) issues.push(issue('dangling-node-reference', `${path}/targetId`, 'internal link target does not exist'));
			if (href !== `#h2w-node-${target}`) issues.push(issue('invalid-field-type', `${path}/href`, 'internal link href must match targetId'));
			if (major === 1 && typeof minor === 'number' && minor < 2) issues.push(issue('invalid-field-type', `${path}/targetId`, 'targetId requires schema 1.2 or later'));
		} else if ((major === 2 || (typeof minor === 'number' && minor >= 2)) && typeof href === 'string' && href.startsWith('#')) {
			issues.push(issue('dangling-node-reference', `${path}/href`, 'internal links require a resolved targetId'));
		}
	}

	// resources: duplicate ids.
	const resources = optionalArray(profile, "resources", issues);
	if (resources !== undefined) {
		const seen = new Map<string, string>();
		for (const [index, entry] of resources.entries()) {
			const id = collectionEntryId(
				entry,
				`/resources/${index}`,
				"resource",
				issues,
			);
			if (id === undefined) {
				continue;
			}
			const firstPath = seen.get(id);
			if (firstPath === undefined) {
				seen.set(id, `/resources/${index}`);
			} else {
				issues.push(
					issue(
						"duplicate-resource-id",
						`/resources/${index}/id`,
						`duplicate resource id '${id}' (first used at ${firstPath})`,
					),
				);
			}
		}
	}

	// footnotes: duplicate ids.
	if (footnotes !== undefined) {
		const seen = new Map<string, string>();
		for (const [index, entry] of footnotes.entries()) {
			const record = asRecord(entry);
			if (record === undefined) {
				continue; // already reported above
			}
			const id = propertyOf(record, "id");
			if (typeof id !== "string") {
				continue; // already reported above
			}
			const firstPath = seen.get(id);
			if (firstPath === undefined) {
				seen.set(id, `/footnotes/${index}`);
			} else {
				issues.push(
					issue(
						"duplicate-footnote-id",
						`/footnotes/${index}/id`,
						`duplicate footnote definition id '${id}' (first defined at ${firstPath})`,
					),
				);
			}
		}
	}

	// references: dangling definitionId / nodeId.
	const references = optionalArray(profile, "references", issues);
	if (references !== undefined) {
		for (const [index, entry] of references.entries()) {
			const referencePath = `/references/${index}`;
			const record = asRecord(entry);
			if (record === undefined) {
				issues.push(
					issue(
						"invalid-field-type",
						referencePath,
						"reference must be an object",
					),
				);
				continue;
			}
			const definitionId = propertyOf(record, "definitionId");
			if (typeof definitionId !== "string") {
				issues.push(
					issue(
						"invalid-field-type",
						`${referencePath}/definitionId`,
						"field 'definitionId' must be a string",
					),
				);
			} else if (!definitionIds.has(definitionId)) {
				issues.push(
					issue(
						"dangling-footnote-reference",
						`${referencePath}/definitionId`,
						`reference points at undefined footnote definition '${definitionId}'`,
					),
				);
			}
			const nodeId = propertyOf(record, "nodeId");
			if (typeof nodeId !== "string") {
				issues.push(
					issue(
						"invalid-field-type",
						`${referencePath}/nodeId`,
						"field 'nodeId' must be a string",
					),
				);
			} else if (!nodeIds.has(nodeId)) {
				issues.push(
					issue(
						"dangling-node-reference",
						`${referencePath}/nodeId`,
						`reference points at node id '${nodeId}' not present in content`,
					),
				);
			}
		}
	}

	// provenance: duplicate ids.
	if (provenanceCollection !== undefined) {
		const seen = new Map<string, string>();
		for (const [index, entry] of provenanceCollection.entries()) {
			const id = collectionEntryId(
				entry,
				`/provenance/${index}`,
				"provenance entry",
				issues,
			);
			if (id === undefined) {
				continue;
			}
			const firstPath = seen.get(id);
			if (firstPath === undefined) {
				seen.set(id, `/provenance/${index}`);
			} else {
				issues.push(
					issue(
						"duplicate-provenance-id",
						`/provenance/${index}/id`,
						`duplicate provenance id '${id}' (first used at ${firstPath})`,
					),
				);
			}
		}
	}

	// RFC-3302 Story B: dangling provenance refs on metadata claims. Claims
	// precede the registry declaration-wise; emitted here (after the registry
	// checks) so the issue order stays deterministic.
	if (checkDanglingProvenance) {
		const metadata = asRecord(propertyOf(profile, "metadata"));
		const claims =
			metadata === undefined ? undefined : propertyOf(metadata, "claims");
		if (Array.isArray(claims)) {
			for (const [index, claimValue] of claims.entries()) {
				const claim = asRecord(claimValue);
				if (claim === undefined) {
					continue; // already reported by the structural pass
				}
				const refs = propertyOf(claim, "provenanceRefs");
				if (!Array.isArray(refs)) {
					continue;
				}
				for (const [refIndex, ref] of refs.entries()) {
					if (
						typeof ref === "string" &&
						isValidProvenanceId(ref) &&
						!provenanceIds.has(ref)
					) {
						issues.push(
							issue(
								"dangling-provenance-reference",
								`/metadata/claims/${index}/provenanceRefs/${refIndex}`,
								`provenance ref '${ref}' has no matching registry entry`,
							),
						);
					}
				}
			}
		}
	}
}

/**
 * Depth-first content walk mirroring {@link validateNode}'s traversal order
 * (children → items → caption → table rows/cells/children). Collects node ids for
 * duplicate detection and later dangling-node checks, reports duplicate ids
 * and dangling `footnoteRef` values at their occurrence paths, and stops
 * descending past the configured depth/node-count gates.
 */
function collectContentInvariants(
	node: unknown,
	path: string,
	depth: number,
	nodeIds: Set<string>,
	seenNodePaths: Map<string, string>,
	reportedDuplicateIds: Set<string>,
	footnoteDefinitionIds: ReadonlySet<string> | undefined,
	provenanceIds: ReadonlySet<string> | undefined,
	budget: TraversalBudget,
	emitDepthIssue: boolean,
	issues: ProfileValidationIssue[],
): void {
	if (!withinBudget(budget, depth, path, emitDepthIssue, issues)) {
		return;
	}
	const record = asRecord(node);
	if (record === undefined) {
		return; // structural issue reported by Story A
	}

	const id = propertyOf(record, "id");
	if (typeof id === "string") {
		nodeIds.add(id);
		const firstPath = seenNodePaths.get(id);
		if (firstPath === undefined) {
			seenNodePaths.set(id, path);
		} else if (!reportedDuplicateIds.has(id)) {
			// Report each duplicated id at most once (first duplicate
			// occurrence), so cyclic structures yield one issue per id plus
			// the depth guard instead of an unbounded issue stream.
			reportedDuplicateIds.add(id);
			issues.push(
				issue(
					"duplicate-node-id",
					`${path}/id`,
					`duplicate node id '${id}' (first used at ${firstPath})`,
				),
			);
		}
	}

	const kind = propertyOf(record, "kind");
	if (kind === 'listItem' && propertyOf(record, 'checked') !== undefined) budget.versionedFields.push(`${path}/checked`);
	if (kind === 'link') budget.internalLinks.push({ target: propertyOf(record, 'targetId'), href: propertyOf(record, 'href'), path });

	if (kind === "footnoteRef") {
		const reference = propertyOf(record, "reference");
		if (
			footnoteDefinitionIds !== undefined &&
			typeof reference === "string" &&
			reference.length > 0 &&
			!footnoteDefinitionIds.has(reference)
		) {
			issues.push(
				issue(
					"dangling-footnote-reference",
					`${path}/reference`,
					`footnote reference '${reference}' has no matching definition`,
				),
			);
		}
	}

	// RFC-3302 Story B: dangling provenance refs on content nodes.
	if (provenanceIds !== undefined) {
		const refs = propertyOf(record, "provenanceRefs");
		if (Array.isArray(refs)) {
			for (const [refIndex, ref] of refs.entries()) {
				if (
					typeof ref === "string" &&
					isValidProvenanceId(ref) &&
					!provenanceIds.has(ref)
				) {
					issues.push(
						issue(
							"dangling-provenance-reference",
							`${path}/provenanceRefs/${refIndex}`,
							`provenance ref '${ref}' has no matching registry entry`,
						),
					);
				}
			}
		}
	}

	for (const field of ["children", "items", "caption"]) {
		const children = propertyOf(record, field);
		if (Array.isArray(children)) {
			for (const [index, child] of children.entries()) {
				collectContentInvariants(
					child,
					`${path}/${field}/${index}`,
					depth + 1,
					nodeIds,
					seenNodePaths,
					reportedDuplicateIds,
					footnoteDefinitionIds,
					provenanceIds,
					budget,
					emitDepthIssue,
					issues,
				);
			}
		}
	}
	if (kind === 'table') for (const [cell, cellPath] of tableCells(record, path)) {
		const children = propertyOf(cell, 'children');
		if (!Array.isArray(children)) continue;
		for (const [index, child] of children.entries()) collectContentInvariants(child, `${cellPath}/children/${index}`, depth + 1, nodeIds, seenNodePaths, reportedDuplicateIds, footnoteDefinitionIds, provenanceIds, budget, emitDepthIssue, issues);
	}
}
