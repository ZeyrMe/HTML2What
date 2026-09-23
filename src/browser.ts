/**
 * RFC-6101 Story B — the browser public entry (`defuddle/browser`).
 *
 * The only public surface is the hard-fork contract: `read` (string input
 * requires the injected `parseHtml` port — no Node parser, no optional
 * dependencies, no host globals) and `exportDocument`, plus the frozen
 * hard-fork constants and types.
 *
 * The legacy `Defuddle` default class and the old response projection were
 * removed from the public entries in Story B; they remain engine-internal
 * until the later stories retire them.
 *
 * The bindings below are `const` re-exports (not `export { x } from`) so
 * the CommonJS build emits plain `exports.read = ...` assignments that
 * Node's cjs-module-lexer detects for named `import('defuddle/browser')`.
 */

import { readDocument as browserReadImpl } from './hard-fork/read';
import { exportDocument as exportDocumentImpl } from './hard-fork/export';

export const read = browserReadImpl;
export const exportDocument = exportDocumentImpl;

export {
	HARD_FORK_PROFILE_SCHEMA_VERSIONS,
	HARD_FORK_EXPORT_FORMATS,
	isHardForkExportFormat,
	isHardForkProfileSchemaVersion,
	HARD_FORK_ERROR_CODES,
	createHardForkError,
	isHardForkErrorCode,
	looksLikeLegacyInput,
} from './hard-fork';
export type {
	HardForkErrorCode,
	HardForkError,
	HardForkIssue,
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
} from './hard-fork';
