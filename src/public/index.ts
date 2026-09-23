/**
 * RFC-5301 — the stable public API surface.
 *
 * `read(input, options)` → frozen validated `DocumentProfile`;
 * `exportDocument(profile, { format, options })` → frozen
 * success/lossy/failure export result. Expected failures are structured
 * results with closed-set error codes; the legacy `Defuddle` API is
 * untouched and remains available from its own entry points.
 */

export { read } from './node';
export { exportDocument } from './export-document';
export { loadRulePackage } from '../rules/loader/load-rule-package';
export {
	createPublicApiFailure,
	isPublicApiErrorCode,
	PUBLIC_API_ERROR_CODES,
} from './errors';
export type {
	PublicApiError,
	PublicApiErrorCode,
	PublicApiIssue,
} from './errors';
export type {
	ReadOptions,
	ReadResult,
	ReadSuccess,
	ReadFailure,
	ExportDocumentOptions,
	ExportDocumentResult,
	ExportDocumentSuccess,
	ExportDocumentLossy,
	ExportDocumentFailure,
} from './contracts';
export type {
	ExportFormat,
	ExportMediaType,
	ExporterOptions,
} from '../exporters/contracts';
export type { ValidatedDocumentProfile } from '../profile/validation/exporter';
export type {
	LoadRulePackageResult,
	LoadedRulePackage,
	RulePackageLoadError,
	RulePackageLoadReason,
	RulePackageLoaderInput,
} from '../rules/loader/contracts';
