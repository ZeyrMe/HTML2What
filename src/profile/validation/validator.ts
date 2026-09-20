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
 * Story B (global duplicate/dangling id indexes) and Story C (schema
 * versioning, fuzz depth gates) are deliberately out of scope.
 */

import type { ProfileNodeKind } from "../nodes";
import { isProfileNodeKind, isValidNodeId } from "../nodes";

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
	| "invalid-metadata-key"
	| "invalid-metadata-confidence"
	| "dangerous-url"
	| "invalid-language"
	| "invalid-latex"
	| "invalid-footnote-reference"
	| "invalid-child";

/** One frozen validation issue: stable code, JSON Pointer path, message. */
export interface ProfileValidationIssue {
	readonly code: ProfileValidationIssueCode;
	/** JSON Pointer style path of the offending value (e.g. `/content/children/2/href`). */
	readonly path: string;
	readonly message: string;
}

/** URL schemes allowed in Profile link `href` / image `src` fields. */
const ALLOWED_URL_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/** A URL must be a scheme-less relative reference or use an allowed scheme. */
const URL_SCHEME_PATTERN = /^[ \t\r\n]*([a-zA-Z][a-zA-Z0-9+.\-]*):/;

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
	// so `java\nscript:` is a scheme URL in browsers. Strip them here too, or
	// a payload could smuggle a dangerous scheme past this allow list.
	const normalized = value.replace(/[\t\n\r]/g, "");
	const match = URL_SCHEME_PATTERN.exec(normalized);
	if (match === null) {
		return; // relative reference or fragment-only URL
	}
	const scheme = `${match[1]?.toLowerCase() ?? ""}:`;
	if (!ALLOWED_URL_SCHEMES.has(scheme)) {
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
	text: ["kind", "id", "location", "value"],
	document: ["kind", "id", "location", "children"],
	unknownBlock: ["kind", "id", "location", "reason", "children"],
	unknownInline: ["kind", "id", "location", "reason", "children"],
	heading: ["kind", "id", "location", "level", "children"],
	paragraph: ["kind", "id", "location", "children"],
	blockquote: ["kind", "id", "location", "children"],
	list: ["kind", "id", "location", "ordered", "items"],
	listItem: ["kind", "id", "location", "children"],
	codeBlock: ["kind", "id", "location", "value", "language"],
	mathBlock: ["kind", "id", "location", "value"],
	table: ["kind", "id", "location", "header", "rows"],
	figure: ["kind", "id", "location", "children", "caption"],
	callout: ["kind", "id", "location", "calloutKind", "children"],
	thematicBreak: ["kind", "id", "location"],
	emphasis: ["kind", "id", "location", "children"],
	strong: ["kind", "id", "location", "children"],
	delete: ["kind", "id", "location", "children"],
	codeInline: ["kind", "id", "location", "value"],
	mathInline: ["kind", "id", "location", "value"],
	link: ["kind", "id", "location", "href", "title", "children"],
	image: ["kind", "id", "location", "src", "alt", "title"],
	break: ["kind", "id", "location"],
	footnoteRef: ["kind", "id", "location", "reference"],
};

const CALLOUT_KINDS: ReadonlySet<string> = new Set([
	"note",
	"tip",
	"important",
	"warning",
	"caution",
]);

/** Report unknown extra properties in sorted order (fail closed, never delete). */
function checkUnexpectedProperties(
	record: Record<string, unknown>,
	kind: ProfileNodeKind,
	path: string,
	issues: ProfileValidationIssue[],
): void {
	const known = new Set<string>(KIND_PROPERTIES[kind]);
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
		case "link":
			if (kind === "link") {
				checkUrlField(record, "href", path, issues);
				checkOptionalString(record, "title", path, issues);
			}
			validateInlineChildren(record, path, issues);
			break;
		case "blockquote":
		case "listItem":
		case "callout": {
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
							"calloutKind must be one of note/tip/important/warning/caution",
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
			checkArrayField(record, "header", path, issues);
			checkArrayField(record, "rows", path, issues);
			const header = propertyOf(record, "header");
			if (Array.isArray(header)) {
				for (const [cellIndex, cell] of header.entries()) {
					validateTableCell(
						cell,
						`${path}/header/${cellIndex}`,
						issues,
					);
				}
			}
			const rows = propertyOf(record, "rows");
			if (Array.isArray(rows)) {
				for (const [rowIndex, row] of rows.entries()) {
					const rowPath = `${path}/rows/${rowIndex}`;
					if (!Array.isArray(row)) {
						issues.push(
							issue(
								"invalid-field-type",
								rowPath,
								"table row must be an array of cells",
							),
						);
						continue;
					}
					for (const [cellIndex, cell] of row.entries()) {
						validateTableCell(
							cell,
							`${rowPath}/${cellIndex}`,
							issues,
						);
					}
				}
			}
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
]);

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

/** Validate one table cell: it must be an array of inline nodes. */
function validateTableCell(
	cell: unknown,
	cellPath: string,
	issues: ProfileValidationIssue[],
): void {
	if (!Array.isArray(cell)) {
		issues.push(
			issue(
				"invalid-field-type",
				cellPath,
				"table cell must be an array of inline nodes",
			),
		);
		return;
	}
	checkChildren(cell, cellPath, INLINE_SLOT_KINDS, issues);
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
): readonly ProfileValidationIssue[] {
	const issues: ProfileValidationIssue[] = [];
	validateNode(input, "$", issues);
	return Object.freeze(issues);
}

/** Closed set of top-level `DocumentProfile` properties (schema version is Story C). */
const PROFILE_FIELDS: readonly string[] = [
	"metadata",
	"content",
	"resources",
	"diagnostics",
	"provenance",
];

/** Closed set of `DocumentMetadata` properties. */
const METADATA_FIELDS: readonly string[] = ["claims"];

/** Closed set of `MetadataClaim` properties. */
const CLAIM_FIELDS: readonly string[] = [
	"key",
	"value",
	"source",
	"confidence",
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
 * content tree. Returns a frozen, deterministic issue list.
 */
export function validateDocumentProfile(
	input: unknown,
): readonly ProfileValidationIssue[] {
	const issues: ProfileValidationIssue[] = [];
	const profile = asRecord(input);
	if (profile === undefined) {
		issues.push(
			issue("not-an-object", "$", "document profile must be an object"),
		);
		return Object.freeze(issues);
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
			validateNode(contentRecord, "/content", issues);
		}
	}

	// reserved collections must at least be arrays
	for (const field of ["resources", "diagnostics", "provenance"]) {
		const value = propertyOf(profile, field);
		if (value === undefined) {
			issues.push(
				issue(
					"missing-field",
					`/${field}`,
					`missing required field '${field}'`,
				),
			);
		} else if (!Array.isArray(value)) {
			issues.push(
				issue(
					"invalid-field-type",
					`/${field}`,
					`field '${field}' must be an array`,
				),
			);
		}
	}

	return Object.freeze(issues);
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
		const confidence = propertyOf(claim, "confidence");
		if (
			typeof confidence !== "number" ||
			!Number.isFinite(confidence) ||
			confidence < 0 ||
			confidence > 1
		) {
			issues.push(
				issue(
					"invalid-metadata-confidence",
					`${claimPath}/confidence`,
					"confidence must be a number in [0, 1]",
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
): void {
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
		case "link":
			recurseChildren(record, "children", path, issues);
			break;
		case "list":
			recurseChildren(record, "items", path, issues);
			break;
		case "figure":
			recurseChildren(record, "children", path, issues);
			recurseChildren(record, "caption", path, issues);
			break;
		case "table": {
			const header = propertyOf(record, "header");
			if (Array.isArray(header)) {
				for (const [cellIndex, cell] of header.entries()) {
					recurseTableCell(
						cell,
						`${path}/header/${cellIndex}`,
						issues,
					);
				}
			}
			const rows = propertyOf(record, "rows");
			if (Array.isArray(rows)) {
				for (const [rowIndex, row] of rows.entries()) {
					if (!Array.isArray(row)) {
						continue;
					}
					for (const [cellIndex, cell] of row.entries()) {
						recurseTableCell(
							cell,
							`${path}/rows/${rowIndex}/${cellIndex}`,
							issues,
						);
					}
				}
			}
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
		);
	}
}

/** Recurse into one table cell's inline nodes. */
function recurseTableCell(
	cell: unknown,
	cellPath: string,
	issues: ProfileValidationIssue[],
): void {
	if (!Array.isArray(cell)) {
		return;
	}
	for (const [nodeIndex, nodeValue] of cell.entries()) {
		validateNode(nodeValue, `${cellPath}/${nodeIndex}`, issues);
	}
}
