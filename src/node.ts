/**
 * RFC-6101 Story B / RFC-7101 — the Node public entry (`html2what-engine` root and
 * `html2what-engine/node`).
 *
 * The only public surface is the canonical contract from `src/api`:
 * `read` (string input parsed with linkedom unless a `parseHtml` port is
 * injected) and `exportDocument`, plus the frozen contract constants and
 * types.
 *
 * The legacy `Defuddle` default class, the old response projection
 * (`DefuddleResponse`) and the old option aliases were removed in Story B;
 * the class was deleted with its production module (`src/defuddle.ts`,
 * RFC-6201 Story D batch 3), and no test-only facade remains in the
 * production or test entry surface.
 *
 * The bindings below are `const` re-exports (not `export { x } from`) so
 * the CommonJS build emits plain `exports.read = ...` assignments that
 * Node's cjs-module-lexer detects for named `import('html2what-engine')` access.
 */

import { read as nodeReadImpl } from './api/node';
import { exportDocument as exportDocumentImpl } from './api/export';

export const read = nodeReadImpl;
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
