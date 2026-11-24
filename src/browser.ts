/**
 * RFC-6101 Story B / RFC-7101 — the browser public entry
 * (`html2what-engine/browser`).
 *
 * The only public surface is the canonical contract from `src/api`:
 * `read` (string input requires the injected `parseHtml` port — no Node
 * parser, no optional dependencies, no host globals) and `exportDocument`,
 * plus the frozen contract constants and types.
 *
 * The legacy `Defuddle` default class and the old response projection were
 * removed from the public entries in Story B; they remain engine-internal
 * until the later stories retire them.
 *
 * The bindings below are `const` re-exports (not `export { x } from`) so
 * the CommonJS build emits plain `exports.read = ...` assignments that
 * Node's cjs-module-lexer detects for named `import('html2what-engine/browser')`.
 */

import { readDocument as browserReadImpl } from './api/read';
import { exportDocument as exportDocumentImpl } from './api/export';

export const read: typeof import('./api/node').read = browserReadImpl;
export const exportDocument = exportDocumentImpl;

export {
	PROFILE_SCHEMA_VERSIONS,
	EXPORT_FORMATS,
	isExportFormat,
	isProfileSchemaVersion,
	API_ERROR_CODES,
	createApiError,
	isApiErrorCode,
	looksLikeLegacyInput,
} from './api';
export type {
	ApiErrorCode,
	ApiError,
	ApiIssue,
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
} from './api';
