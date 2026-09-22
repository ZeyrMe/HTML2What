/**
 * RFC-5301 Story A/B/C — the public `exportDocument` API.
 *
 * `exportDocument(profile, request)` is the trust boundary for exports:
 * both halves are validated fail-closed (RFC-5101 Story B request
 * validator, re-rooted under `/profile` and `/options`) before any
 * exporter is selected; an unknown format fails closed with
 * `UNSUPPORTED_FORMAT`. Validation success routes through the static
 * `BUILT_IN_EXPORTER_REGISTRY`, preserving the exporter contract's
 * success/lossy/failure semantics verbatim; a registry/renderer failure is
 * mapped to a structured `EXPORT_FAILED` result with no `output` field.
 *
 * Module constraints: DOM-free; no host globals; every returned value is
 * deeply frozen; no error exposes a cause, stack or internal path.
 */

import { EXPORT_FORMATS, isExportFormat } from '../exporters/contracts';
import type {
	ExportFormat,
	ExportOutcome,
	ExporterOptions,
} from '../exporters/contracts';
import {
	BUILT_IN_EXPORTER_REGISTRY,
	runRegisteredExporter,
} from '../exporters/registry';
import {
	validateExporterRequest,
} from '../profile/validation/exporter';
import type { ValidatedDocumentProfile } from '../profile/validation/exporter';
import { createPublicApiFailure } from './errors';
import type {
	ExportDocumentOptions,
	ExportDocumentResult,
} from './contracts';

/** One registry/renderer diagnostic mapped to a public issue (no internals). */
function diagnosticIssues(outcome: ExportOutcome): readonly {
	readonly code: string;
	readonly path: string;
	readonly message: string;
}[] {
	return outcome.diagnostics.map((diagnostic) => ({
		code: diagnostic.code,
		path: diagnostic.path === '' ? '/profile' : `/profile${diagnostic.path}`,
		message: `export diagnostic: ${diagnostic.code}`,
	}));
}

/** A brand-less validated profile from the request validator. */
function exportProfile(profile: ValidatedDocumentProfile): ValidatedDocumentProfile {
	return profile;
}

/**
 * Export a validated Document Profile into one of the closed-set built-in
 * formats. Fail-closed: an invalid profile, invalid options or an unknown
 * format returns a structured `failure` without invoking an exporter.
 *
 * @param profile Untrusted profile value (validated here, never guessed).
 * @param request The export request: closed-set `format` plus optional
 * closed-set `ExporterOptions`.
 * @returns A frozen discriminated `ExportDocumentResult`; never throws for
 * expected failures.
 */
export function exportDocument(
	profile: unknown,
	request: ExportDocumentOptions,
): ExportDocumentResult {
	// --- Request shape (fail-closed before anything else) ------------------
	if (
		typeof request !== 'object' ||
		request === null ||
		Array.isArray(request)
	) {
		const payload = createPublicApiFailure(
			'OPTIONS_INVALID',
			'export request must be an object',
			[
				{
					code: 'request-not-an-object',
					path: '',
					message: 'export request must be a plain object',
				},
			],
		);
		return Object.freeze({ status: 'failure' as const, ...payload, diagnostics: payload.issues });
	}
	const requestRecord = request as { format?: unknown; options?: unknown };

	// --- Format: closed set, checked before any exporter lookup -----------
	const format: unknown = requestRecord.format;
	if (typeof format !== 'string' || !isExportFormat(format)) {
		const payload = createPublicApiFailure(
			'UNSUPPORTED_FORMAT',
			`unsupported export format '${String(format)}'`,
			[
				{
					code: 'format-unknown',
					path: '/format',
					message: `format must be one of: ${EXPORT_FORMATS.join(', ')}`,
				},
			],
		);
		return Object.freeze({ status: 'failure' as const, ...payload, diagnostics: payload.issues });
	}

	// --- Profile + options: RFC-5101 Story B fail-closed validation -------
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
		const payload = createPublicApiFailure(
			hasProfileIssue ? 'PROFILE_INVALID' : 'OPTIONS_INVALID',
			hasProfileIssue
				? 'the supplied profile failed profile validation'
				: 'the supplied export options failed validation',
			validation.issues,
		);
		return Object.freeze({ status: 'failure' as const, ...payload, diagnostics: payload.issues });
	}

	// --- Registry export (success/lossy/failure semantics preserved) ------
	const outcome = runRegisteredExporter(
		BUILT_IN_EXPORTER_REGISTRY,
		exportProfile(validation.profile),
		format,
		validation.options,
	);
	if (outcome.status === 'failure') {
		const payload = createPublicApiFailure(
			'EXPORT_FAILED',
			'the export failed; see issues for the stable diagnostic codes',
			diagnosticIssues(outcome),
		);
		return Object.freeze({ status: 'failure' as const, ...payload, diagnostics: payload.issues });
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
