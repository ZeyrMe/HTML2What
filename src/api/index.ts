/**
 * RFC-6101 Story A / RFC-7101 — the frozen canonical public contract
 * (moved from the `hard-fork` migration namespace to the neutral `src/api`).
 *
 * The successor engine's only stable surface: `read` (string input via the
 * injected `parseHtml` port; use the Node adapter for linkedom-backed
 * string parsing) and `exportDocument`. Old `DefuddleResponse` inputs,
 * old Profile schemas, the legacy `markdown` flavor and every compatibility
 * gate are outside this contract and rejected fail-closed.
 */

export { readDocument as read } from './read';
export { exportDocument } from './export';
export {
	PROFILE_SCHEMA_VERSIONS,
	EXPORT_FORMATS,
	isExportFormat,
	isProfileSchemaVersion,
} from './contracts';
export {
	API_ERROR_CODES,
	createApiError,
	isApiErrorCode,
	looksLikeLegacyInput,
} from './errors';
export type {
	ApiErrorCode,
	ApiError,
	ApiIssue,
} from './errors';
export type {
	SiteRule,
	ReadOptions,
	ReadResult,
	ReadSuccess,
	ReadFailure,
	ExportOptions,
	ExportResult,
	ExportSuccess,
	ExportLossy,
	ExportFailure,
	ExportFormat,
} from './contracts';
