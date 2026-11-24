/**
 * RFC-6101 Story A / RFC-7101 — the canonical `exportDocument` API
 * (`src/api`).
 *
 * `exportDocument(profile, request)` is the trust boundary for hard-fork
 * exports. Both halves are validated fail-closed before any exporter is
 * selected:
 * - the format must be a member of the closed `EXPORT_FORMATS`
 *   set (the legacy `markdown` flavor family is not part of the contract);
 * - the profile is checked at the outermost layer for the frozen
 *   `schemaVersion` closed set — a missing version is `PROFILE_INVALID`,
 *   an old/unknown schema shape is `LEGACY_INPUT_REJECTED`, and a legacy
 *   `DefuddleResponse`-shaped payload is rejected outright. No
 *   compatibility coercion is attempted.
 *
 * Validation success routes through the static built-in exporter registry,
 * preserving the exporter contract's success/lossy/failure semantics
 * verbatim.
 *
 * Module constraints: DOM-free; no host globals; every returned value is
 * frozen; no error exposes a cause, stack or internal path.
 */

import {
	BUILT_IN_EXPORTER_REGISTRY,
	runRegisteredExporter,
} from '../exporters/registry';
import { validateExporterRequest } from './export-validation';
import type { ExporterOptions } from '../exporters/contracts';
import { createApiError, looksLikeLegacyInput } from './errors';
import type { ApiIssue } from './errors';
import {
	EXPORT_FORMATS,
	isExportFormat,
	isProfileSchemaVersion,
} from './contracts';
import type {
	ExportOptions,
	ExportResult,
} from './contracts';

function failure(
	code: Parameters<typeof createApiError>[0],
	message: string,
	issues: readonly ApiIssue[],
): ExportResult {
	const error = createApiError(code, message, issues);
	return Object.freeze({
		status: 'failure' as const,
		error,
		issues: error.issues,
	});
}

/**
 * Export a validated hard-fork Profile into one of the closed-set formats.
 * Fail-closed: an invalid profile, an old-schema profile, invalid options
 * or an unknown format returns a structured failure without invoking an
 * exporter.
 */
export function exportDocument(
	profile: unknown,
	request: ExportOptions,
): ExportResult {
	// --- Request shape (fail-closed before anything else) -----------------
	if (
		typeof request !== 'object' ||
		request === null ||
		Array.isArray(request)
	) {
		return failure('OPTIONS_INVALID', 'export request must be an object', [
			{ code: 'request-not-an-object', path: '', message: 'export request must be a plain object' },
		]);
	}
	const requestRecord = request as { format?: unknown; options?: unknown };
	for (const key of Object.keys(requestRecord)) {
		if (key !== 'format' && key !== 'options') {
			return failure('OPTIONS_INVALID', 'export request contains an unknown property', [
				{ code: 'request-unexpected-property', path: `/${key}`, message: `unexpected export request property '${key}'` },
			]);
		}
	}

	// --- Format: closed set, checked before any exporter lookup -----------
	const format: unknown = requestRecord.format;
	if (typeof format !== 'string' || !isExportFormat(format)) {
		return failure('UNSUPPORTED_FORMAT', `unsupported export format '${String(format)}'`, [
			{
				code: 'format-unknown',
				path: '/format',
				message: `format must be one of: ${EXPORT_FORMATS.join(', ')}`,
			},
		]);
	}

	// --- Outermost profile checks: explicit legacy rejection --------------
	if (looksLikeLegacyInput(profile)) {
		return failure('LEGACY_INPUT_REJECTED', 'legacy inputs are not part of the hard-fork export contract', [
			{ code: 'legacy-response-rejected', path: '/profile', message: 'pass a ValidatedDocumentProfile from the hard-fork read API' },
		]);
	}
	if (typeof profile === 'object' && profile !== null) {
		const record = profile as Record<string, unknown>;
		if (!Object.prototype.hasOwnProperty.call(record, 'schemaVersion')) {
			return failure('PROFILE_INVALID', 'the supplied profile is missing its schema version', [
				{ code: 'missing-schema-version', path: '/profile/schemaVersion', message: 'an explicit schemaVersion is required at the export boundary' },
			]);
		}
		const schemaVersion = Object.getOwnPropertyDescriptor(record, 'schemaVersion');
		if (!schemaVersion || !('value' in schemaVersion)) {
			return failure('PROFILE_INVALID', 'profile schemaVersion must be a data property', [
				{ code: 'invalid-field-type', path: '/profile/schemaVersion', message: 'schemaVersion must be a data property' },
			]);
		}
		if (!isProfileSchemaVersion(schemaVersion.value)) {
			return failure('LEGACY_INPUT_REJECTED', 'the supplied profile uses an old or unknown schema version', [
				{ code: 'schema-version-not-in-closed-set', path: '/profile/schemaVersion', message: 'the hard-fork contract accepts exactly the frozen Profile schema version set; no coercion is attempted' },
			]);
		}
	}

	// --- Full RFC-5101 Story B fail-closed validation ---------------------
	const validation = validateExporterRequest({
		profile,
		...(!Object.prototype.hasOwnProperty.call(requestRecord, 'options')
			? {}
			: { options: requestRecord.options as ExporterOptions }),
	});
	if (validation.status === 'failure') {
		const hasProfileIssue = validation.issues.some(
			(issue) => issue.path === '/profile' || issue.path.startsWith('/profile/'),
		);
		return failure(
			hasProfileIssue ? 'PROFILE_INVALID' : 'OPTIONS_INVALID',
			hasProfileIssue
				? 'the supplied profile failed profile validation'
				: 'the supplied export options failed validation',
			validation.issues.map((issue) => ({
				code: issue.code,
				path: issue.path,
				message: issue.message,
			})),
		);
	}

	// --- Registry export (success/lossy/failure semantics preserved) ------
	const outcome = runRegisteredExporter(
		BUILT_IN_EXPORTER_REGISTRY,
		validation.profile,
		format,
		validation.options,
	);
	if (outcome.status === 'failure') {
		return failure('EXPORT_FAILED', 'the export failed; see issues for the stable diagnostic codes', outcome.diagnostics.map((diagnostic) => ({
			code: diagnostic.code,
			path: diagnostic.path === '' ? '/profile' : `/profile${diagnostic.path}`,
			message: `export diagnostic: ${diagnostic.code}`,
		})));
	}
	if (outcome.status === 'lossy') {
		return Object.freeze({
			status: 'lossy' as const,
			output: outcome.output,
			mediaType: outcome.mediaType,
			degradations: outcome.degradations,
			diagnostics: outcome.diagnostics,
			capabilities: outcome.capabilities,
		});
	}
	return Object.freeze({
		status: 'success' as const,
		output: outcome.output,
		mediaType: outcome.mediaType,
		diagnostics: outcome.diagnostics,
		capabilities: outcome.capabilities,
	});
}
