/**
 * RFC-6101 Story A / RFC-7101 — canonical public contract freeze
 * (`src/api`, moved out of the hard-fork migration namespace).
 *
 * The single frozen contract surface of the successor engine: the new
 * `read` / `exportDocument` result unions, the closed-set error model, the
 * frozen Profile schema version set and the closed-set export format set.
 *
 * This module deliberately depends on:
 * - the new Profile data model (`profile/document`) for the frozen schema
 *   version — the P3 profile schema *is* the new hard-fork Profile schema;
 *   the closed set below accepts exactly one version and nothing else;
 * - the new exporter contract (`exporters/contracts`) type-only for the
 *   result payload shapes (degradations, diagnostics, capabilities).
 *
 * It deliberately does NOT depend on `DefuddleResponse`, the legacy
 * `markdown` flavor, the compatibility gate or any projection of the old
 * public API. Old inputs are rejected explicitly (see `./errors`), never
 * coerced.
 *
 * Module constraints: pure types and frozen constants only; DOM-free; no
 * host globals; no runtime engine imports beyond `profile/document`.
 */

import { PROFILE_SCHEMA_VERSION } from '../profile/document';
import type { ProfileSchemaVersion } from '../profile/document';
import type {
	ExportDiagnostic,
	ExportMediaType,
	ExporterCapabilitySummary,
	ExporterOptions,
} from '../exporters/contracts';

// ---------------------------------------------------------------------------
// Profile schema closed set
// ---------------------------------------------------------------------------

/**
 * The closed set of Profile schema versions accepted by the hard-fork
 * contract. Exactly one frozen version: the new-engine Profile schema.
 * A Profile with a missing, older or unknown `schemaVersion` is rejected
 * at the outermost layer — no backward-compatible coercion, no field
 * mapping, no ABI tolerance.
 */
export const PROFILE_SCHEMA_VERSIONS: readonly Readonly<ProfileSchemaVersion>[] =
	Object.freeze([Object.freeze({ major: 1, minor: 0 }), PROFILE_SCHEMA_VERSION]);

/** Structural check for a value matching the frozen schema version set. */
export function isProfileSchemaVersion(
	value: unknown,
): value is ProfileSchemaVersion {
	if (typeof value !== 'object' || value === null) return false;
	const major: unknown = Object.getOwnPropertyDescriptor(value, 'major')?.value;
	const minor: unknown = Object.getOwnPropertyDescriptor(value, 'minor')?.value;
	return (
		typeof major === 'number' &&
		typeof minor === 'number' &&
		PROFILE_SCHEMA_VERSIONS.some(
			(version) =>
				version.major === major && version.minor === minor,
		)
	);
}

// ---------------------------------------------------------------------------
// Export format closed set
// ---------------------------------------------------------------------------

/**
 * Export formats of the hard-fork contract. The legacy `markdown` flavor
 * family (the RFC-5102/5103 compatibility target) is not part of the new
 * contract; its runtime removal is Story C.
 */
export type ExportFormat =
	| 'commonmark'
	| 'gfm'
	| 'obsidian'
	| 'html'
	| 'plain';

/** Stable enumeration (deterministic order). */
export const EXPORT_FORMATS: readonly ExportFormat[] =
	Object.freeze(['commonmark', 'gfm', 'obsidian', 'html', 'plain']);

/** Runtime guard for the closed format set (fail-closed on unknown values). */
export function isExportFormat(
	value: unknown,
): value is ExportFormat {
	if (typeof value !== 'string') return false;
	return EXPORT_FORMATS.some((format) => format === value);
}

// ---------------------------------------------------------------------------
// read contract
// ---------------------------------------------------------------------------

/** Options for the hard-fork `read`. */
export type { SiteRule } from '../rules/contracts';

export interface ReadOptions {
	/** Ordered declarative DOM rules supplied by the host. */
	readonly rules?: readonly import('../rules/contracts').SiteRule[];
	/** Effective page URL for resolution and extractor matching. Optional. */
	readonly url?: string;
	/** Include projected pipeline diagnostics in a successful read. */
	readonly diagnostics?: boolean;
	/** Injected string→Document port for string input (browser hosts). */
	readonly parseHtml?: (html: string, url?: string) => Document;
}

/** A successful read: the frozen, validated hard-fork Document Profile. */
export interface ReadSuccess {
	readonly status: 'success';
	readonly profile: import('../profile/validation/validated-profile').ValidatedDocumentProfile;
	readonly diagnostics: readonly import('./errors').ApiIssue[];
}

/** A recoverable read failure; no profile is produced. */
export interface ReadFailure {
	readonly status: 'failure';
	readonly error: import('./errors').ApiError;
	readonly issues: readonly import('./errors').ApiIssue[];
}

export type ReadResult =
	| ReadSuccess
	| ReadFailure;

// ---------------------------------------------------------------------------
// exportDocument contract
// ---------------------------------------------------------------------------

/** One complete hard-fork export request. */
export interface ExportOptions {
	readonly format: ExportFormat;
	readonly options?: ExporterOptions;
}

/** A clean export: output with no applied fallback. */
export interface ExportSuccess {
	readonly status: 'success';
	readonly output: string;
	readonly mediaType: ExportMediaType;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: ExporterCapabilitySummary;
}

/** A lossy export: output plus queryable per-(kind, strategy) degradations. */
export interface ExportLossy {
	readonly status: 'lossy';
	readonly output: string;
	readonly mediaType: ExportMediaType;
	readonly degradations: readonly import('../exporters/contracts').ExportDegradation[];
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: ExporterCapabilitySummary;
}

/** A recoverable export failure; no output is produced. */
export interface ExportFailure {
	readonly status: 'failure';
	readonly error: import('./errors').ApiError;
	readonly issues: readonly import('./errors').ApiIssue[];
}

export type ExportResult =
	| ExportSuccess
	| ExportLossy
	| ExportFailure;
