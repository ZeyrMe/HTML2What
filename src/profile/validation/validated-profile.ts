/**
 * Profile-owned validation and opaque branding. A successful result deep-copies
 * and freezes the validated document; source input is never mutated or aliased.
 * This module has no dependency on output formats, options or exporters.
 */
import type { DocumentProfile } from '../document';
import { validateDocumentProfile, type ProfileValidationIssue } from './validator';

const validatedProfileBrand = Symbol("defuddle.ValidatedDocumentProfile");

/**
 * A `DocumentProfile` that passed `validateDocumentProfile` with zero
 * issues (required explicit schema version included). Opaque: plain `DocumentProfile`
 * objects, `NormalizedHtml` strings and DOM `Document` values are not
 * assignable here — a renderer can never be asked to guess-repair an
 * invalid profile, invalid input fails at the boundary instead.
 */
export type ValidatedDocumentProfile = Readonly<DocumentProfile> & {
	readonly [validatedProfileBrand]: true;
};

export type ProfileValidationResult =
	| { readonly status: 'success'; readonly profile: ValidatedDocumentProfile }
	| { readonly status: 'failure'; readonly issues: readonly ProfileValidationIssue[] };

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

/**
 * Validate one untrusted value as an exporter input profile.
 *
 * Runs the existing DOM-free `validateDocumentProfile`, which (per
 * RFC-6201) requires an explicit `schemaVersion` and strictly checks it
 * against the engine's current Profile schema version. Any reported issue
 * returns the frozen issues under the `failure` discriminant without
 * minting a brand; only a zero-issue profile becomes a
 * `ValidatedDocumentProfile` (deep-copied and deeply frozen; the input is
 * untouched). No renderer is called from here.
 */
export function validateProfile(
	input: unknown,
): ProfileValidationResult {
	const issues: ProfileValidationIssue[] = [];
	const record = typeof input === "object" && input !== null && !Array.isArray(input) ? input : undefined;
	if (record === undefined) {
		issues.push(
			Object.freeze({ code: "not-an-object", path: "$", message: "document profile must be an object" }),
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

