/**
 * Profile-owned validation and opaque branding. A successful result deep-copies
 * and freezes the validated document; source input is never mutated or aliased.
 * This module has no dependency on output formats, options or exporters.
 */
import { upgradeLegacyTables } from './legacy-tables';
import { PROFILE_SCHEMA_VERSION } from '../document';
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
 * Check the data representation before schema reads or recursive copying.
 * Symbols/accessors/non-enumerable fields are not JSON data. In particular,
 * schema validation cannot see a cycle hidden behind a symbol, but cloning
 * every own property used to follow it and overflow the stack.
 * The private brand is the sole permitted symbol and is never traversed.
 */
function copyProfileData(input: object): { ok: true; value: object } | { ok: false; issue: ProfileValidationIssue } {
	const active = new WeakSet<object>();
	const copies = new WeakMap<object, object>();
	let visited = 0;
	const fail = (code: ProfileValidationIssue['code'], path: string, message: string): ProfileValidationIssue =>
		Object.freeze({ code, path: path || '$', message });
	const visit = (value: unknown, path: string, depth: number): ProfileValidationIssue | undefined => {
		if (++visited > 1_000_000) return fail('node-count-exceeded', path, 'profile data exceeds the copy budget');
		// Content nodes have a separate 256-depth limit; arrays add levels here.
		if (depth > 1024) return fail('depth-exceeded', path, 'profile data exceeds the copy depth limit');
		if (typeof value !== 'object' || value === null) return undefined;
		if (active.has(value)) return fail('invalid-field-type', path, 'profile data must be acyclic');
		active.add(value);
		const keys = Reflect.ownKeys(value);
		if (keys.length > 1_000_000 - visited) return fail('node-count-exceeded', path, 'profile data exceeds the copy budget');
		if (Array.isArray(value) && value.length > 1_000_000) return fail('node-count-exceeded', path, 'profile array exceeds the copy budget');
		const copy = Array.isArray(value) ? new Array(value.length) : {};
		copies.set(value, copy);
		for (const key of keys) {
			if (key === validatedProfileBrand) continue;
			if (typeof key === 'symbol') return fail('unexpected-property', path, 'symbol properties are not profile data');
			if (Array.isArray(value) && key === 'length') continue;
			const childPath = `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
			const descriptor = Object.getOwnPropertyDescriptor(value, key);
			if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
				return fail('invalid-field-type', childPath, 'profile fields must be enumerable data properties');
			}
			if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) return fail('unexpected-property', childPath, 'profile arrays may only contain indexed items');
			const issue = visit(descriptor.value, childPath, depth + 1);
			if (issue) return issue;
			const child = descriptor.value;
			Object.defineProperty(copy, key, {
				value: typeof child === 'object' && child !== null ? copies.get(child) : child,
				enumerable: true, configurable: true, writable: true,
			});
		}
		active.delete(value);
		return undefined;
	};
	try {
		const issue = visit(input, '', 0);
		if (issue) return { ok: false, issue };
		return { ok: true, value: copies.get(input) ?? {} };
	} catch { return { ok: false, issue: fail('invalid-field-type', '', 'profile data could not be inspected') }; }
}

/** Freeze only our private, bounded data snapshot; never touch caller objects. */
function freezeData(value: unknown): void {
	if (typeof value !== 'object' || value === null) return;
	for (const child of Object.values(value)) freezeData(child);
	Object.freeze(value);
}

/** Brand the validated private snapshot, then freeze it without another copy. */
function mintValidatedProfile(profile: object): ValidatedDocumentProfile {
	Object.defineProperty(profile, validatedProfileBrand, { value: true });
	freezeData(profile);
	return profile as ValidatedDocumentProfile;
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
	const data = copyProfileData(record);
	if (!data.ok) return Object.freeze({ status: 'failure', issues: Object.freeze([data.issue]) });
	upgradeLegacyTables(data.value);
	const profileIssues = validateDocumentProfile(data.value);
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
		profile: mintValidatedProfile(Object.assign(data.value, { schemaVersion: PROFILE_SCHEMA_VERSION })),
	});
}

