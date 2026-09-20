/**
 * RFC-4301 Story B — declarative RulePackage manifest contracts.
 *
 * Pure data types only: a rule package manifest declares its id, version,
 * target engine range, rule files, and a verifiable content hash. Official
 * and external packages share this data format. A manifest can never carry
 * scripts, dynamic imports, handler URLs, or any executable code — external
 * packages may only *reference* already-published handlers (RFC-4201).
 *
 * Module constraints (mirroring the engineering constraints and the
 * `src/rules/schema/` boundary):
 * - Pure and DOM-free: no imports besides pure data contracts, no host
 *   globals, no concrete linkedom/JSDOM/browser classes, no `fetch`.
 * - No `any`, no type-escape assertions, no metaprogramming, no dynamic
 *   imports.
 * - Unknown fields are rejected (`package-validate.ts`) so typos never
 *   silently take effect.
 *
 * Runtime validation of unknown input lives in `package-validate.ts`
 * (Story B: total constructor with unknown-field, path-traversal,
 * duplicate-file, version, range, and hash checks). Canonical serialization
 * and hash *computation* are RFC-4301 Story C and deliberately out of scope;
 * this module only reserves the verifiable hash field.
 */

// ---------------------------------------------------------------------------
// Versions and engine ranges
// ---------------------------------------------------------------------------

/**
 * A parsed semantic version comparator (`op` + version). Comparators within
 * one {@link EngineRange} combine with AND. Semantic range resolution
 * (interval math) belongs to RFC-4302/4303 and is out of scope here.
 */
export interface EngineComparator {
	/** One of `=`, `^`, `~`, `>`, `>=`, `<`, `<=`. */
	readonly op: '=' | '^' | '~' | '>' | '>=' | '<' | '<=';
	/** The comparator's semantic version (validated, no build metadata). */
	readonly version: string;
}

/** A parsed engine compatibility range: one or more AND-combined comparators. */
export interface EngineRange {
	readonly comparators: readonly EngineComparator[];
}

// ---------------------------------------------------------------------------
// Package manifest
// ---------------------------------------------------------------------------

/**
 * Frozen rule package manifest accepted by `createPackageManifest`. Every
 * field is data; files are relative POSIX paths inside the package with no
 * traversal, and `hash` is a `sha256-…` integrity value over the package
 * contents (computed by Story C tooling, verified by the host).
 */
export interface RulePackageManifest {
	/** Stable, unique package id in `namespace.name` form. */
	readonly id: string;
	/** Package version (semantic versioning, no build metadata). */
	readonly version: string;
	/** Engine versions this package is compatible with. */
	readonly engineRange: EngineRange;
	/**
	 * Rule files inside the package. Relative POSIX paths, `.json` only,
	 * unique, no traversal or absolute paths.
	 */
	readonly files: readonly string[];
	/** `sha256-<64 lowercase hex>` content hash of the package contents. */
	readonly hash: string;
}

// ---------------------------------------------------------------------------
// Closed field set (single source of truth for the constructor/validator)
// ---------------------------------------------------------------------------

export const PACKAGE_MANIFEST_FIELDS: ReadonlySet<string> = new Set([
	'id',
	'version',
	'engineRange',
	'files',
	'hash'
]);
