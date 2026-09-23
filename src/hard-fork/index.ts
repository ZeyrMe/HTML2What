/**
 * RFC-6101 Story A — the frozen hard-fork public contract.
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
	HARD_FORK_PROFILE_SCHEMA_VERSIONS,
	HARD_FORK_EXPORT_FORMATS,
	isHardForkExportFormat,
	isHardForkProfileSchemaVersion,
} from './contracts';
export {
	HARD_FORK_ERROR_CODES,
	createHardForkError,
	isHardForkErrorCode,
	looksLikeLegacyInput,
} from './errors';
export type {
	HardForkErrorCode,
	HardForkError,
	HardForkIssue,
} from './errors';
export type {
	HardForkReadOptions,
	HardForkReadResult,
	HardForkReadSuccess,
	HardForkReadFailure,
	HardForkExportOptions,
	HardForkExportResult,
	HardForkExportSuccess,
	HardForkExportLossy,
	HardForkExportFailure,
	HardForkExportFormat,
} from './contracts';
