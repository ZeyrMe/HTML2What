/**
 * RFC-6101 Story A — production Node entry for the hard-fork contract
 * (`defuddle/hardfork`).
 *
 * Re-exports the hard-fork `read` through the Node adapter (linkedom for
 * string input) plus the DOM-free `exportDocument`. These are `const`
 * bindings (not `export { x } from`) so the CommonJS build emits plain
 * `exports.read = ...` assignments that Node's cjs-module-lexer detects
 * for named `import('defuddle/hardfork')` access.
 *
 * The legacy entries (`defuddle`, `defuddle/compat`, `defuddle/full`) are
 * untouched here; their removal is Story B.
 */

import { read as nodeReadImpl } from './hard-fork/node';
import { exportDocument as exportDocumentImpl } from './hard-fork/export';

export const read = nodeReadImpl;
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
