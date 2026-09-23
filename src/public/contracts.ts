/**
 * RFC-5301 Story A/B/C — public `read`/`exportDocument` result contracts.
 *
 * Pure types and frozen defaults only: no runtime engine imports, no DOM,
 * no host globals. `ReadResult` and `ExportDocumentResult` are
 * discriminated unions on `status`; failure variants carry the structured
 * `PublicApiError` plus queryable issues and never carry `output`.
 */

import type { PublicApiError, PublicApiIssue } from './errors';
import type { ValidatedDocumentProfile } from '../profile/validation/exporter';
import type {
	ExporterCapabilitySummary,
	ExportDegradation,
	ExportDiagnostic,
	ExportFormat,
	ExportMediaType,
	ExporterOptions,
} from '../exporters/contracts';

/**
 * Options for `read`.
 * - `url`: effective page URL used for URL resolution and extractor
 *   matching. Optional.
 * - `useAsync`: controls whether the legacy source adapter may perform
 *   asynchronous fallback work; `read` itself is always Promise-based.
 * - `parseHtml`: injected string→Document port. Browser hosts that cannot
 *   reach the Node linkedom adapter supply their own parser here; the
 *   engine never touches a host global.
 */
export interface ReadOptions {
	readonly url?: string;
	readonly useAsync?: boolean;
	/**
	 * Include aggregated pipeline diagnostics in a successful result.  The
	 * default is false so existing reads keep the legacy low-overhead path.
	 */
	readonly diagnostics?: boolean;
	readonly parseHtml?: (html: string, url?: string) => Document;
}

/** A successful read: the frozen, validated Document Profile. */
export interface ReadSuccess {
	readonly status: 'success';
	readonly profile: ValidatedDocumentProfile;
	readonly diagnostics: readonly PublicApiIssue[];
}

/** A recoverable read failure; no profile is produced. */
export interface ReadFailure {
	readonly status: 'failure';
	readonly error: PublicApiError;
	readonly issues: readonly PublicApiIssue[];
}

export type ReadResult = ReadSuccess | ReadFailure;

/** One complete export request: closed-set format plus exporter options. */
export interface ExportDocumentOptions {
	readonly format: ExportFormat;
	readonly options?: ExporterOptions;
}

/** A clean export: output with no applied fallback. */
export interface ExportDocumentSuccess {
	readonly status: 'success';
	readonly output: string;
	readonly mediaType: ExportMediaType;
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: ExporterCapabilitySummary;
}

/** A lossy export: output plus queryable per-(kind, strategy) degradations. */
export interface ExportDocumentLossy {
	readonly status: 'lossy';
	readonly output: string;
	readonly mediaType: ExportMediaType;
	readonly degradations: readonly ExportDegradation[];
	readonly diagnostics: readonly ExportDiagnostic[];
	readonly capabilities: ExporterCapabilitySummary;
}

/**
 * A terminal export failure. Deliberately has no `output` field (the key is
 * absent, not merely `undefined`).
 */
export interface ExportDocumentFailure {
	readonly status: 'failure';
	readonly error: PublicApiError;
	readonly issues: readonly PublicApiIssue[];
	readonly diagnostics: readonly PublicApiIssue[];
}

export type ExportDocumentResult =
	| ExportDocumentSuccess
	| ExportDocumentLossy
	| ExportDocumentFailure;
