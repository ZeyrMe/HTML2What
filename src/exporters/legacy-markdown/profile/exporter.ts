/**
 * RFC-5102 — the Profile-based legacy markdown exporter.
 *
 * Implements the RFC-5101 `ProfileExporter` port over the Story A/B/C
 * renderer (`./renderer`): a validated `ValidatedDocumentProfile` in, a
 * frozen discriminated `ExportOutcome` out. Story B adds deterministic
 * YAML frontmatter from profile metadata only (`./frontmatter`, gated by
 * `common.includeFrontmatter`). Story C maps math, footnotes and callouts
 * natively (no plain-text degradation) and wires this exporter into the
 * RFC-5101 built-in registry (`../../registry`), replacing the placeholder
 * `renderer: null` markdown entry; the P2 `NormalizedHtml` legacy adapter
 * stays untouched.
 *
 * Failure policy: with the default `'lossy'` policy any degradation the
 * renderer recorded surfaces as a `lossy` outcome (output preserved, queryable
 * per kind/strategy); with `'fail'` the first degradation fails the export
 * with no output, because the caller declared it cannot accept degradation.
 *
 * Module constraints: DOM-free; runtime imports stay inside `exporters/`;
 * `profile/*` stays type-only (the validated-profile brand). Stateless
 * class: no mutable instance or module state, so concurrent export calls
 * cannot interfere.
 */

import {
	createExporterOptions,
	createExportFailure,
	createExportLossy,
	createExportSuccess,
	type ExportFormat,
	type ExportOutcome,
	type ExporterOptions,
	type ProfileExporter,
	type ValidatedDocumentProfile
} from '../../contracts';
import { renderLegacyFrontmatter } from './frontmatter';
import { renderProfileMarkdown } from './renderer';

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = 'markdown';

/** Media type of every output produced by the legacy markdown flavor. */
const MEDIA_TYPE = 'text/markdown' as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: 'legacy-md/unsupported-format',
	path: ''
} as const);

/**
 * Renders a validated document profile into the legacy markdown flavor
 * behind the RFC-5101 exporter port. Options are canonicalized through the
 * contract factory, so omitted fields take the versioned defaults
 * (`failurePolicy: 'lossy'`, `flavor: 'legacy-markdown'`).
 */
export class LegacyProfileMarkdownExporter implements ProfileExporter {
	export(profile: ValidatedDocumentProfile, format: ExportFormat, options?: ExporterOptions): ExportOutcome {
		if (format !== SUPPORTED_FORMAT) {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: [UNSUPPORTED_FORMAT_DIAGNOSTIC]
			});
		}
		const canonicalOptions = createExporterOptions(options);
		const flavor = canonicalOptions.formats?.markdown?.flavor ?? 'legacy-markdown';
		if (flavor !== 'legacy-markdown') {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: [UNSUPPORTED_FORMAT_DIAGNOSTIC]
			});
		}

		const rendered = renderProfileMarkdown(profile);
		// Story B: frontmatter reads only the profile's metadata claims (never
		// the page head/base) and is a pure prefix of the body output; it never
		// changes the outcome status.
		const output = canonicalOptions.common?.includeFrontmatter
			? `${renderLegacyFrontmatter(profile)}${rendered.output}`
			: rendered.output;
		if (rendered.degradations.length === 0) {
			return createExportSuccess({
				output,
				mediaType: MEDIA_TYPE,
				diagnostics: rendered.diagnostics,
				capabilities: rendered.capabilities
			});
		}
		if (canonicalOptions.common?.failurePolicy === 'fail') {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: rendered.diagnostics,
				capabilities: rendered.capabilities
			});
		}
		return createExportLossy({
			output,
			mediaType: MEDIA_TYPE,
			diagnostics: rendered.diagnostics,
			capabilities: rendered.capabilities,
			degradations: rendered.degradations
		});
	}
}
