/**
 * RFC-4302 Story B — semantic-version parsing, ordering, and caret-range
 * compatibility for handler static linking.
 *
 * The rule compiler resolves a rule's declared handler `version` against the
 * version published in the registry manifest. Policy (RFC-4202: handler
 * version expresses behavior/params contract):
 * - the declared version is a caret-style requirement: within the same
 *   compatible major line (full SemVer caret semantics, including the 0.x
 *   and 0.0.x special cases) and not older than the declared version;
 * - a published prerelease satisfies the requirement only when it shares the
 *   exact `major.minor.patch` tuple with the declared lower bound (standard
 *   SemVer range semantics for prereleases).
 *
 * Module constraints:
 * - Pure and DOM-free; no imports, no host globals, no metaprogramming.
 * - No `any`, no type-escape assertions, no non-null assertions.
 * - Total: parsing returns `undefined` instead of throwing.
 */

/** A parsed semantic version (no build metadata — manifests are canonical). */
export interface SemverVersion {
	readonly major: number;
	readonly minor: number;
	readonly patch: number;
	/** Dotted prerelease identifiers; empty for release versions. */
	readonly prerelease: readonly string[];
}

/**
 * Strict SemVer pattern (no build metadata), matching the canonical subset
 * accepted by `src/rules/schema/package-validate.ts`.
 */
const SEMVER_PATTERN =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

/**
 * Parse a strict semantic version (no leading zeros, no build metadata).
 * Returns `undefined` for anything else; never throws.
 */
export function parseSemverVersion(value: string): SemverVersion | undefined {
	const match = SEMVER_PATTERN.exec(value);
	if (match === null) {
		return undefined;
	}
	const major = Number(match[1]);
	const minor = Number(match[2]);
	const patch = Number(match[3]);
	const prereleaseRaw = match[4];
	const prerelease =
		prereleaseRaw === undefined ? [] : Object.freeze(prereleaseRaw.split('.'));
	return Object.freeze({ major, minor, patch, prerelease });
}

function isNumericIdentifier(identifier: string): boolean {
	return /^(0|[1-9]\d*)$/.test(identifier);
}

function comparePrereleaseIdentifiers(a: string, b: string): number {
	const aNumeric = isNumericIdentifier(a);
	const bNumeric = isNumericIdentifier(b);
	if (aNumeric && bNumeric) {
		const aNumber = Number(a);
		const bNumber = Number(b);
		return aNumber < bNumber ? -1 : aNumber > bNumber ? 1 : 0;
	}
	if (aNumeric) return -1; // numeric identifiers sort below alphanumeric
	if (bNumeric) return 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Total SemVer precedence ordering. Returns a negative number when `a`
 * precedes `b`, a positive number when `a` follows `b`, and `0` when both
 * have equal precedence. Never throws.
 */
export function compareSemver(a: SemverVersion, b: SemverVersion): number {
	if (a.major !== b.major) return a.major - b.major;
	if (a.minor !== b.minor) return a.minor - b.minor;
	if (a.patch !== b.patch) return a.patch - b.patch;

	// A release outranks any prerelease of the same tuple.
	if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
	if (a.prerelease.length === 0) return 1;
	if (b.prerelease.length === 0) return -1;

	const length = Math.min(a.prerelease.length, b.prerelease.length);
	for (let i = 0; i < length; i++) {
		const aIdentifier = a.prerelease[i];
		const bIdentifier = b.prerelease[i];
		if (aIdentifier === undefined || bIdentifier === undefined) {
			continue;
		}
		const compared = comparePrereleaseIdentifiers(aIdentifier, bIdentifier);
		if (compared !== 0) return compared;
	}
	return a.prerelease.length - b.prerelease.length;
}

function sameTuple(a: SemverVersion, b: SemverVersion): boolean {
	return a.major === b.major && a.minor === b.minor && a.patch === b.patch;
}

/**
 * Caret-range compatibility: does `published` satisfy `^declared`?
 *
 * Standard caret semantics (including the `0.x` and `0.0.x` special cases)
 * plus the prerelease rule: a published prerelease only satisfies the range
 * when it shares the exact `major.minor.patch` tuple with the declared
 * lower bound.
 */
export function satisfiesCaret(
	declared: SemverVersion,
	published: SemverVersion
): boolean {
	if (published.prerelease.length > 0 && !sameTuple(published, declared)) {
		return false;
	}
	if (compareSemver(published, declared) < 0) {
		return false;
	}
	if (declared.major > 0) {
		return published.major === declared.major;
	}
	if (declared.minor > 0) {
		return (
			published.major === 0 && published.minor === declared.minor
		);
	}
	return (
		published.major === 0 &&
		published.minor === declared.minor &&
		published.patch === declared.patch
	);
}
