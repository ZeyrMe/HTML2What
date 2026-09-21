/**
 * RFC-5202 Story B — the Profile-based CommonMark exporter.
 *
 * Implements the RFC-5101 `ProfileExporter` port over the Story B renderer
 * (`./renderer`): a validated `ValidatedDocumentProfile` in, a frozen
 * discriminated `ExportOutcome` out, rendering strict CommonMark only —
 * GFM tables, task lists, strikethrough, math and footnote syntax never
 * appear in the output; those behaviors take the readable fallbacks declared
 * by the RFC-5201 capability matrix and surface as queryable degradations.
 *
 * The exporter is deliberately independent of the legacy renderer
 * (`exporters/legacy-markdown/`): it shares only the flavor-neutral Story A
 * primitives (`./primitives`) and the frozen frontmatter prefix builder for
 * the `common.includeFrontmatter` option; nothing under
 * `exporters/legacy-markdown/` is modified by RFC-5202. Flavor selection in
 * the contract's closed option set still names the legacy dialect, so this
 * exporter accepts the `markdown` format and renders its own CommonMark
 * semantics regardless of the legacy-flavor default the option carries —
 * widening `MarkdownFlavor` is a contracts change owned by RFC-5101/5202
 * Story C wiring, not by this module.
 *
 * Failure policy: with the default `'lossy'` policy any degradation the
 * renderer recorded surfaces as a `lossy` outcome (output preserved,
 * queryable per kind/strategy); with `'fail'` the first degradation fails
 * the export with no output.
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
} from '../contracts';
import { renderLegacyFrontmatter } from '../legacy-markdown/profile/frontmatter';
import { renderProfileCommonMark } from './renderer';

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = 'markdown';

/** Media type of every output produced by the CommonMark flavor. */
const MEDIA_TYPE = 'text/markdown' as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: 'commonmark/unsupported-format',
	path: ''
} as const);

/**
 * Renders a validated document profile into strict CommonMark behind the
 * RFC-5101 exporter port. Options are canonicalized through the contract
 * factory, so omitted fields take the versioned defaults
 * (`failurePolicy: 'lossy'`).
 */
export class CommonMarkProfileExporter implements ProfileExporter {
	export(
		profile: ValidatedDocumentProfile,
		format: ExportFormat,
		options?: ExporterOptions
	): ExportOutcome {
		if (format !== SUPPORTED_FORMAT) {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: [UNSUPPORTED_FORMAT_DIAGNOSTIC]
			});
		}
		const canonicalOptions = createExporterOptions(options);

		const rendered = renderProfileCommonMark(profile);
		// Frontmatter reuses the shared frozen metadata-only prefix builder;
		// it is a pure prefix of the body output and never changes status.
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
