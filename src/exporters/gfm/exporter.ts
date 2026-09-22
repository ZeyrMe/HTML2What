/**
 * RFC-5202 Story C — the Profile-based GFM exporter.
 *
 * Implements the RFC-5101 `ProfileExporter` port over the Story C GFM
 * renderer (`./renderer`): a validated `ValidatedDocumentProfile` in, a
 * frozen discriminated `ExportOutcome` out, rendering GitHub Flavored
 * Markdown — pipe tables, task lists, strikethrough and autolinks are
 * native; math stays behind a raw-HTML fallback; footnote references and
 * figures take the readable fallbacks declared by the RFC-5201 capability
 * matrix (`gfm` column) and surface as queryable degradations.
 *
 * Independence: this exporter shares only the flavor-neutral Story A
 * primitives (`../commonmark/primitives`) and the frozen frontmatter
 * prefix builder with the other markdown exporters; nothing under
 * `exporters/commonmark/` or `exporters/legacy-markdown/` is modified.
 *
 * Flavor selection: like the Story B CommonMark exporter, this exporter is
 * registered under the dedicated `gfm` format (RFC-5202 Story C wiring)
 * and renders its own dialect semantics regardless of the markdown
 * option's flavor; the `markdown` format routes to this exporter when
 * `formats.markdown.flavor` is `'gfm'`.
 *
 * Failure policy: `'lossy'` (default) surfaces every renderer degradation
 * as a `lossy` outcome with the output preserved; `'fail'` fails the export
 * on the first degradation with no output.
 *
 * Module constraints: DOM-free; runtime imports stay inside `exporters/`;
 * `profile/*` stays type-only. Stateless class: no mutable instance or
 * module state, so concurrent export calls cannot interfere.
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
	type ValidatedDocumentProfile,
} from "../contracts";
import { renderLegacyFrontmatter } from "../legacy-markdown/profile/frontmatter";
import { renderProfileGfm } from "./renderer";

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = "gfm";

/** Media type of every output produced by the GFM flavor. */
const MEDIA_TYPE = "text/markdown" as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: "gfm/unsupported-format",
	path: "",
} as const);

/**
 * Renders a validated document profile into GFM behind the RFC-5101
 * exporter port. Options are canonicalized through the contract factory,
 * so omitted fields take the versioned defaults (`failurePolicy: 'lossy'`).
 */
export class GfmProfileExporter implements ProfileExporter {
	export(
		profile: ValidatedDocumentProfile,
		format: ExportFormat,
		options?: ExporterOptions,
	): ExportOutcome {
		if (format !== SUPPORTED_FORMAT) {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: [UNSUPPORTED_FORMAT_DIAGNOSTIC],
			});
		}
		const canonicalOptions = createExporterOptions(options);

		const rendered = renderProfileGfm(profile);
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
				capabilities: rendered.capabilities,
			});
		}
		if (canonicalOptions.common?.failurePolicy === "fail") {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics: rendered.diagnostics,
				capabilities: rendered.capabilities,
			});
		}
		return createExportLossy({
			output,
			mediaType: MEDIA_TYPE,
			diagnostics: rendered.diagnostics,
			capabilities: rendered.capabilities,
			degradations: rendered.degradations,
		});
	}
}
