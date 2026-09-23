/**
 * RFC-5302 browser entry (`defuddle/browser`).
 *
 * Re-exports the RFC-5301 public API (`read` / `exportDocument`) through the
 * browser adapter: no Node parser imports, no optional-dependency imports,
 * no host globals. String input requires the injected `parseHtml` port.
 *
 * The re-exports below are `const` bindings (not `export { x } from`) so the
 * CommonJS build emits plain `exports.read = ...` assignments that Node's
 * cjs-module-lexer can detect for named `import('defuddle/browser')`.
 */

import { read as browserReadImpl } from './public/browser';
import { exportDocument as exportDocumentImpl } from './public/export-document';
import { loadRulePackage as loadRulePackageImpl } from './rules/loader/load-rule-package';

export const read = browserReadImpl;
export const exportDocument = exportDocumentImpl;
export const loadRulePackage = loadRulePackageImpl;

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
	PublicApiError,
	PublicApiErrorCode,
	PublicApiIssue,
	LoadRulePackageResult,
	LoadedRulePackage,
	RulePackageLoadError,
	RulePackageLoadReason,
	RulePackageLoaderInput
} from './public';
