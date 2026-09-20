/**
 * RFC-4301 Story B — runtime constructor/validation for RulePackage manifest.
 *
 * Total, never-throwing validation of (possibly remote) manifest-shaped
 * input from `unknown`: shape checking with unknown-field rejection
 * (typos — and hostile extras like handler URLs or dynamic-import specs —
 * must never silently take effect), package-relative path checking (no
 * absolute paths, no traversal, no duplicates), semantic-version and engine
 * range checking, and sha256 integrity-string checking. Accepted results
 * are frozen plain data.
 *
 * This is deliberately *not* the full parser/serializer: canonical
 * serialization, hash computation, and cross-file consistency checks are
 * RFC-4301 Story C; rule-file contents and handler references against the
 * registry are RFC-4302.
 *
 * Module constraints:
 * - Pure and DOM-free; no imports besides this schema's pure contracts.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports. Values are inspected structurally; rejected values are never
 *   evaluated, fetched, or imported in any way.
 * - All emitted errors are frozen plain data; the constructor never throws.
 */

import { PACKAGE_MANIFEST_FIELDS } from './package-contracts';
import type { EngineComparator, EngineRange, RulePackageManifest } from './package-contracts';

// ---------------------------------------------------------------------------
// Error shape
// ---------------------------------------------------------------------------

/** Why a manifest-shaped input was rejected. */
export type PackageManifestReason =
	| 'not-an-object'
	| 'undeclared-field'
	| 'not-a-string'
	| 'not-a-string-list'
	| 'empty-id'
	| 'invalid-id-format'
	| 'missing-manifest-field'
	| 'invalid-version'
	| 'invalid-engine-range'
	| 'missing-files'
	| 'invalid-file-path'
	| 'duplicate-file'
	| 'invalid-hash';

/** One frozen validation error; `field` names the offender when known. */
export interface PackageManifestError {
	readonly reason: PackageManifestReason;
	readonly field?: string;
}

/** Discriminated result shared by this module's validators. */
export type PackageManifestResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: PackageManifestError };

function fail(
	reason: PackageManifestReason,
	field?: string
): { ok: false; error: PackageManifestError } {
	return {
		ok: false,
		error: Object.freeze({
			reason,
			...(field !== undefined ? { field } : {})
		})
	};
}

/** Narrow `unknown` to a plain object record (never throws). */
function asRecord(value: unknown): Record<string, unknown> | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return undefined;
	}
	return value as Record<string, unknown>;
}

/** Reject any present field outside `allowed` (unknown-field rejection). */
function rejectUnknownFields(
	record: Record<string, unknown>,
	allowed: ReadonlySet<string>,
	fieldPrefix: string
): PackageManifestError | undefined {
	for (const key of Object.keys(record)) {
		if (!allowed.has(key)) {
			return fail('undeclared-field', `${fieldPrefix}${key}`).error;
		}
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// Semantic version
// ---------------------------------------------------------------------------

/**
 * Full SemVer pattern (major.minor.patch, no leading zeros except `0`,
 * optional dotted prerelease identifiers) — deliberately without build
 * metadata: a signed/hashed manifest must be canonical.
 */
const SEMVER_PATTERN =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;

function isSemver(value: string): boolean {
	return SEMVER_PATTERN.test(value);
}

// ---------------------------------------------------------------------------
// Engine range
// ---------------------------------------------------------------------------

/** Ordered operator prefixes, longest first, so prefixes match exactly once. */
const ENGINE_OPS = ['>=', '<=', '^', '~', '>', '<', '='] as const;

/**
 * Validate an engine compatibility range string. Space-separated AND of
 * comparators; each comparator is a mandatory operator (`=`, `^`, `~`, `>`,
 * `>=`, `<`, `<=`) followed by a full semantic version. Anything else —
 * bare versions, wildcard `x` ranges, hyphen ranges, `||` unions, or
 * non-data values — is rejected as `invalid-engine-range` to keep the
 * accepted subset canonical.
 */
function validateEngineRange(value: unknown): PackageManifestResult<EngineRange> {
	if (typeof value !== 'string' || value === '') {
		return fail('invalid-engine-range', 'engineRange');
	}
	if (value.trim() !== value || /\s/.test(value.replace(/ /g, ''))) {
		return fail('invalid-engine-range', 'engineRange');
	}
	const parts = value.split(' ');
	if (parts.length === 0 || parts.some((part) => part === '')) {
		return fail('invalid-engine-range', 'engineRange');
	}
	const comparators: EngineComparator[] = [];
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (part === undefined) {
			return fail('invalid-engine-range', 'engineRange');
		}
		let matched = false;
		for (const op of ENGINE_OPS) {
			if (!part.startsWith(op)) continue;
			const version = part.slice(op.length);
			if (version === '' || !isSemver(version)) {
				return fail('invalid-engine-range', `engineRange[${i}]`);
			}
			comparators.push(Object.freeze({ op, version }));
			matched = true;
			break;
		}
		if (!matched) {
			return fail('invalid-engine-range', `engineRange[${i}]`);
		}
	}
	return { ok: true, value: Object.freeze({ comparators: Object.freeze(comparators) }) };
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/**
 * Validate a package-relative file path. Rules: plain string; relative POSIX
 * path (no leading `/`, no drive letters, no backslashes, no URL schemes);
 * no `.`/`..` segments (traversal); no empty or `.`-only segments; `.json`
 * suffix; reasonable length. Any non-string value (functions, objects,
 * handler URLs) fails as `invalid-file-path`.
 */
function validateFilePath(value: unknown, index: number): PackageManifestResult<string> {
	const field = `files[${index}]`;
	if (typeof value !== 'string' || value === '') {
		return fail('invalid-file-path', field);
	}
	// Absolute paths, UNC paths, drive letters, backslashes, and any URL
	// (including handler URLs or dynamic-import specifiers) are rejected.
	if (
		value.startsWith('/') ||
		value.startsWith('\\') ||
		value.includes('\\') ||
		value.includes('://') ||
		value.includes(':') ||
		/[\s\u0000-\u001f]/.test(value)
	) {
		return fail('invalid-file-path', field);
	}
	const segments = value.split('/');
	for (let i = 0; i < segments.length; i++) {
		const segment = segments[i];
		if (segment === undefined || segment === '' || segment === '.' || segment === '..') {
			return fail('invalid-file-path', `${field}[${i}]`);
		}
	}
	if (!value.endsWith('.json')) {
		return fail('invalid-file-path', field);
	}
	return { ok: true, value };
}

function validateFiles(value: unknown): PackageManifestResult<readonly string[]> {
	if (!Array.isArray(value) || value.length === 0) {
		return fail('missing-files', 'files');
	}
	const seen = new Set<string>();
	const files: string[] = [];
	for (let i = 0; i < value.length; i++) {
		const result = validateFilePath(value[i], i);
		if (!result.ok) return result;
		if (seen.has(result.value)) {
			return fail('duplicate-file', `files[${i}]`);
		}
		seen.add(result.value);
		files.push(result.value);
	}
	return { ok: true, value: Object.freeze(files) };
}

// ---------------------------------------------------------------------------
// Hash
// ---------------------------------------------------------------------------

const HASH_PATTERN = /^sha256-[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------
// Manifest constructor
// ---------------------------------------------------------------------------

/** `namespace.name` id format shared by rules, handlers, and packages. */
const ID_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/**
 * Construct a frozen {@link RulePackageManifest} from `unknown` input,
 * rejecting:
 * - any unknown field (typos and executable extras — handler URLs, dynamic
 *   import specifiers, inline scripts — never silently take effect);
 * - non-data values anywhere a string/list is declared;
 * - missing or malformed `id`/`version` (semantic versioning, canonical,
 *   no build metadata);
 * - an `engineRange` outside the accepted comparator subset;
 * - an empty `files` list, or entries with absolute paths, traversal,
 *   non-POSIX separators, non-`.json` suffixes, or duplicates;
 * - a `hash` that is not `sha256-<64 lowercase hex>`.
 *
 * Never throws; check `ok` before reading `value`.
 */
export function createPackageManifest(input: unknown): PackageManifestResult<RulePackageManifest> {
	try {
		return createPackageManifestUnchecked(input);
	} catch {
		return fail('not-an-object');
	}
}

function createPackageManifestUnchecked(
	input: unknown
): PackageManifestResult<RulePackageManifest> {
	const record = asRecord(input);
	if (record === undefined) {
		return fail('not-an-object');
	}
	const unknown = rejectUnknownFields(record, PACKAGE_MANIFEST_FIELDS, '');
	if (unknown !== undefined) return { ok: false, error: unknown };

	const id = record['id'];
	if (typeof id !== 'string') {
		return fail('not-a-string', 'id');
	}
	if (id === '') {
		return fail('empty-id', 'id');
	}
	if (!ID_PATTERN.test(id)) {
		return fail('invalid-id-format', 'id');
	}

	const version = record['version'];
	if (version === undefined) {
		return fail('missing-manifest-field', 'version');
	}
	if (typeof version !== 'string' || !isSemver(version)) {
		return fail('invalid-version', 'version');
	}

	if (record['engineRange'] === undefined) {
		return fail('missing-manifest-field', 'engineRange');
	}
	const engineRangeResult = validateEngineRange(record['engineRange']);
	if (!engineRangeResult.ok) return engineRangeResult;

	if (record['files'] === undefined) {
		return fail('missing-manifest-field', 'files');
	}
	const filesResult = validateFiles(record['files']);
	if (!filesResult.ok) return filesResult;

	const hash = record['hash'];
	if (typeof hash !== 'string' || !HASH_PATTERN.test(hash)) {
		return fail('invalid-hash', 'hash');
	}

	const manifest: RulePackageManifest = Object.freeze({
		id,
		version,
		engineRange: engineRangeResult.value,
		files: filesResult.value,
		hash
	});
	return { ok: true, value: manifest };
}
