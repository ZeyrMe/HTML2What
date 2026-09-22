/**
 * RFC-5204 Story C — the Profile-based plain text exporter.
 *
 * Implements the RFC-5101 `ProfileExporter` port over the Story A/B plain
 * text renderer (`./renderer`): a validated `ValidatedDocumentProfile` in,
 * a frozen discriminated `ExportOutcome` out, emitting readable plain text
 * (no markup syntax; structure carried by whitespace and punctuation).
 *
 * The renderer never degrades a behavior — every profile kind has a
 * readable plain-text representation or a reported diagnostic — so the
 * outcome is `success` carrying the renderer's diagnostics; there is no
 * `lossy` branch and `common.failurePolicy` cannot fire here. Frontmatter
 * is not part of the plain text contract and is ignored. The only format
 * option is `formats.plain.includeLinkUrls` (default `false`).
 *
 * Module constraints: DOM-free, read-only; runtime imports stay inside
 * `exporters/`; `profile/*` stays type-only (the validated-profile brand).
 * Stateless class: no mutable instance or module state, so concurrent
 * export calls cannot interfere.
 */

import {
	createExporterOptions,
	createExportFailure,
	createExportSuccess,
	type ExportFormat,
	type ExportOutcome,
	type ExporterOptions,
	type ProfileExporter,
	type ValidatedDocumentProfile,
} from "../contracts";
import { renderPlainText } from "./renderer";

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = "plain";

/** Media type of every output produced by the plain text format. */
const MEDIA_TYPE = "text/plain" as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: "plain/unsupported-format",
	path: "",
} as const);

/**
 * Renders a validated document profile into readable plain text behind the
 * RFC-5101 exporter port. Options are canonicalized through the contract
 * factory, so `formats.plain.includeLinkUrls` takes its versioned default
 * (`false`) when omitted.
 */
export class PlainTextProfileExporter implements ProfileExporter {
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
		const rendered = renderPlainText(profile, {
			includeLinkUrls:
				canonicalOptions.formats?.plain?.includeLinkUrls ?? false,
		});
		return createExportSuccess({
			output: rendered.output,
			mediaType: MEDIA_TYPE,
			diagnostics: rendered.diagnostics,
		});
	}
}
