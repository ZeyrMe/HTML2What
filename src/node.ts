/**
 * RFC-6101 Story B — the Node public entry (`defuddle` root and
 * `defuddle/node`).
 *
 * The only public surface is the hard-fork contract: `read` (string input
 * parsed with linkedom unless a `parseHtml` port is injected) and
 * `exportDocument`, plus the frozen hard-fork constants and types.
 *
 * The legacy `Defuddle` default class, the old response projection
 * (`DefuddleResponse`) and the old option aliases were removed in Story B;
 * the class was deleted with its production module (`src/defuddle.ts`,
 * RFC-6201 Story D batch 3); it survives only as a historical test-only
 * facade under `tests/helpers/legacy-facade.ts` until the legacy tests are
 * migrated (Story D batch 4).
 *
 * The bindings below are `const` re-exports (not `export { x } from`) so
 * the CommonJS build emits plain `exports.read = ...` assignments that
 * Node's cjs-module-lexer detects for named `import('defuddle')` access.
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
