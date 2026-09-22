/**
 * RFC-5203 Story C — the composed Obsidian markdown exporter.
 *
 * Composes Story A and Story B into the RFC-5101 exporter port:
 *
 * - **Story A** (`./semantic-renderer`) renders the validated profile's
 *   content tree into the Obsidian markdown flavor — native callouts
 *   (`> [!type]`), `$`/`$$` math, resolved `[^label]` footnotes — and
 *   returns per-kind capabilities, degradations and stable diagnostics.
 * - **Story B** (`./options`) supplies the pure policy functions the
 *   exporter wires in as the renderer's injected hooks: the YAML
 *   frontmatter serializer, the explicit URL→target wiki-link mapping, and
 *   the attachment path mapping/folder policy (all fail-closed on unsafe
 *   paths and mappings).
 *
 * The exporter is registered under the dedicated `obsidian` format
 * (RFC-5203 Story C wiring); the `markdown` format routes to this exporter
 * when `formats.markdown.flavor` is `'obsidian'`. Obsidian-private options
 * travel through the local {@link ObsidianExporterCallOptions} extension:
 * the RFC contract's `export` method keeps the closed `ExporterOptions`
 * shape, and
 * {@link ObsidianMarkdownProfileExporter.exportWithFlavorOptions} is the
 * full-fidelity entry point the registry wiring calls for flavor-routed
 * Obsidian exports.
 *
 * Outcome policy mirrors the RFC-5202 CommonMark exporter: with the default
 * `'lossy'` policy renderer-recorded degradations surface as a `lossy`
 * outcome (output preserved, queryable per kind/strategy); with `'fail'`
 * the first degradation fails the export with no output. Option-policy
 * diagnostics (unsafe wiki-link targets, unsafe attachment paths) never
 * change the status by themselves — they are queryable on the outcome.
 *
 * Module constraints (RFC-2301 / RFC-5203 boundary):
 * - DOM-free, vault-free, storage-free, read-only: the profile is only
 *   read; no DOM import, no host global, no filesystem or `node:*` access,
 *   no network. The only runtime imports are sibling modules inside
 *   `exporters/`.
 * - Stateless class: no mutable instance or module state, every call
 *   builds fresh frozen inputs and results, so concurrent export calls
 *   cannot interfere.
 * - No registry mutation: this module does not touch the shared exporter
 *   registry; the main agent wires it later.
 */

import {
	createExporterOptions,
	createExportFailure,
	createExportLossy,
	createExportSuccess,
	type CommonExportOptions,
	type ExportFormat,
	type ExportOutcome,
	type ExporterOptions,
	type ProfileExporter,
	type ValidatedDocumentProfile,
} from "../contracts";
import {
	convertObsidianWikiLink,
	createObsidianOptions,
	renderObsidianFrontmatter,
	resolveObsidianAttachmentPath,
	type ObsidianExportOptions,
} from "./options";
import {
	renderObsidianSemantic,
	type ObsidianSemanticRenderHooks,
} from "./semantic-renderer";

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = "obsidian";

/** Media type of every output produced by the Obsidian markdown flavor. */
const MEDIA_TYPE = "text/markdown" as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: "obsidian-md/unsupported-format",
	path: "",
} as const);

/**
 * RFC-5203 Story C local contract extension: the full-fidelity call options
 * — the contract's generic common options plus the Obsidian-private flavor
 * options from Story B. The closed field set stays local until the main
 * agent freezes it into `exporters/contracts`.
 */
export interface ObsidianExporterCallOptions {
	readonly common?: CommonExportOptions;
	readonly obsidian?: ObsidianExportOptions;
}

/**
 * Builds the Story A renderer hooks from canonicalized Story B options.
 * Pure: every callback closes over frozen option data only and forwards to
 * the fail-closed Story B policy functions.
 */
function buildRenderHooks(
	obsidian: Readonly<ObsidianExportOptions>,
): Readonly<ObsidianSemanticRenderHooks> {
	const hooks: {
		convertLink?: ObsidianSemanticRenderHooks["convertLink"];
		resolveAttachment?: ObsidianSemanticRenderHooks["resolveAttachment"];
	} = {};
	const wikiLinks = obsidian.wikiLinks;
	if (wikiLinks?.enabled) {
		hooks.convertLink = (href, label) => {
			const result = convertObsidianWikiLink(href, label, wikiLinks);
			if (result.status === "wiki-link") {
				return {
					markdown: result.markdown,
					diagnostics: result.diagnostics,
				};
			}
			// Rejection keeps the standard link; surface the diagnostic only.
			return result.diagnostics.length > 0
				? { markdown: "", diagnostics: result.diagnostics }
				: undefined;
		};
	}
	const attachments = obsidian.attachments;
	if (attachments?.enabled) {
		hooks.resolveAttachment = (src) => {
			const result = resolveObsidianAttachmentPath(src, attachments);
			if (result.status === "rewritten") {
				return { path: result.path, diagnostics: result.diagnostics };
			}
			// Rejection keeps the original src; surface the diagnostic only.
			return result.diagnostics.length > 0
				? { path: src, diagnostics: result.diagnostics }
				: undefined;
		};
	}
	return Object.freeze(hooks);
}

/**
 * Renders a validated document profile into Obsidian markdown behind the
 * RFC-5101 exporter port. The contract-level `export` accepts the closed
 * `ExporterOptions` set (frontmatter and failure policy); Obsidian-private
 * flavor options are ignored here and served by
 * {@link exportWithFlavorOptions}.
 */
export class ObsidianMarkdownProfileExporter implements ProfileExporter {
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
		return this.exportWithFlavorOptions(profile, {
			common: options?.common,
		});
	}

	/**
	 * The full-fidelity entry point: generic common options (canonicalized
	 * through the contract factory so `failurePolicy` defaults apply) plus
	 * the Obsidian-private Story B options (frontmatter, wiki links,
	 * attachment paths), each applied only when explicitly enabled.
	 */
	exportWithFlavorOptions(
		profile: ValidatedDocumentProfile,
		options?: ObsidianExporterCallOptions,
	): ExportOutcome {
		const canonical = createExporterOptions({ common: options?.common });
		const common = canonical.common ?? {};
		const obsidian = createObsidianOptions(options?.obsidian);

		const rendered = renderObsidianSemantic(
			profile,
			buildRenderHooks(obsidian),
		);
		// Both flags default to `false` in their own canonical forms, so the
		// flavor flag ORs with the contract-level flag (never `??`, which a
		// `false` default would short-circuit).
		const includeFrontmatter =
			(obsidian.includeFrontmatter ?? false) ||
			(common.includeFrontmatter ?? false);
		const output = includeFrontmatter
			? `${renderObsidianFrontmatter(profile)}${rendered.output}`
			: rendered.output;

		if (rendered.degradations.length === 0) {
			return createExportSuccess({
				output,
				mediaType: MEDIA_TYPE,
				diagnostics: rendered.diagnostics,
				capabilities: rendered.capabilities,
			});
		}
		if (common.failurePolicy === "fail") {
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
