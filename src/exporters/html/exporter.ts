/**
 * RFC-5204 Story C — the Profile-based safe HTML exporter.
 *
 * Implements the RFC-5101 `ProfileExporter` port over the Story A safe HTML
 * serializer (`./serializer`): a validated `ValidatedDocumentProfile` in, a
 * frozen discriminated `ExportOutcome` out, emitting a restricted HTML
 * document (whitelisted elements/attributes only, escaped text and
 * attributes).
 *
 * Output modes (`formats.html.mode`, default `'fragment'`):
 * - `fragment`: the bare restricted body content (no `<html>`/`<body>`
 *   wrapper) — byte-identical to the Story A/B fragment contract.
 * - `document`: the fragment wrapped in a full
 *   `<!DOCTYPE html><html><head>...</head><body>...</body></html>`
 *   skeleton. The skeleton tags are static literals assembled here (never
 *   from profile data); only whitelisted metadata values cross the shared
 *   escaping choke points (`./escaping`) at the point of emission.
 *
 * Metadata boundary (`formats.html.includeMetadata`, default `false`):
 * only meaningful in `document` mode. The closed claim whitelist is
 * `title` (as `<title>` text), `description` and `author` (as
 * `<meta name="..." content="...">` attributes); every other claim key is
 * ignored without a diagnostic. For each key the highest-confidence
 * non-null claim wins (ties keep the profile's canonical claim order).
 * Requesting metadata in `fragment` mode adds the stable
 * `html/metadata-requires-document-mode` diagnostic and still returns the
 * unchanged fragment.
 *
 * Degradations: the serializer applies declared fallbacks for unknown
 * markup, out-of-shape attributes and rejected URLs; those surface as
 * queryable `degradations` and — with `common.failurePolicy: 'fail'` —
 * flip the outcome to `failure` (real policy behavior, not a stub).
 * Frontmatter is not part of the HTML contract and is ignored.
 *
 * Module constraints: DOM-free, read-only; runtime imports stay inside
 * `exporters/`; `profile/*` stays type-only (the validated-profile brand
 * and metadata claim types). Stateless class: no mutable instance or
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
import type { MetadataClaim } from "../../profile/document";
import { serializeHtmlFragment } from "./serializer";
import { escapeHtmlAttribute, escapeHtmlText } from "./escaping";

/** The only format this exporter serves (RFC-5101 closed set member). */
const SUPPORTED_FORMAT: ExportFormat = "html";

/** Media type of every output produced by the HTML format. */
const MEDIA_TYPE = "text/html" as const;

/** Stable failure diagnostic for an unsupported format request. */
const UNSUPPORTED_FORMAT_DIAGNOSTIC = Object.freeze({
	code: "html/unsupported-format",
	path: "",
} as const);

/** Stable diagnostic when metadata is requested in fragment mode. */
const METADATA_REQUIRES_DOCUMENT_MODE = Object.freeze({
	code: "html/metadata-requires-document-mode",
	path: "",
} as const);

/**
 * Closed whitelist of metadata claim keys that may enter the `<head>`
 * (RFC-5204 metadata boundary). Deterministic emission order.
 */
const HEAD_METADATA_KEYS: readonly ("title" | "description" | "author")[] =
	Object.freeze(["title", "description", "author"]);

/**
 * Pick the head value for one whitelisted key: the highest-confidence
 * non-null claim; ties keep the profile's canonical (key, source, value)
 * claim order. Claims without a numeric `confidence` (provenance-cited)
 * compete with confidence `0`.
 */
function pickHeadClaim(
	claims: readonly MetadataClaim[],
	key: (typeof HEAD_METADATA_KEYS)[number],
): MetadataClaim | undefined {
	let best: MetadataClaim | undefined;
	for (const claim of claims) {
		if (claim.key !== key || claim.value === null) continue;
		if (
			best === undefined ||
			(claim.confidence ?? 0) > (best.confidence ?? 0)
		) {
			best = claim;
		}
	}
	return best;
}

/**
 * Render the whitelisted metadata claims into `<head>` children. Static
 * tag/attribute names only; every profile-derived value crosses the shared
 * escaping choke points exactly once.
 */
function renderHead(profile: ValidatedDocumentProfile): string {
	const parts: string[] = [];
	for (const key of HEAD_METADATA_KEYS) {
		const claim = pickHeadClaim(profile.metadata.claims, key);
		if (claim === undefined || claim.value === null) continue;
		if (key === "title") {
			parts.push(`<title>${escapeHtmlText(claim.value)}</title>`);
		} else {
			parts.push(
				`<meta name="${key}" content="${escapeHtmlAttribute(claim.value)}">`,
			);
		}
	}
	return parts.join("");
}

/**
 * Serialize a validated document profile into restricted HTML behind the
 * RFC-5101 exporter port. Options are canonicalized through the contract
 * factory, so `formats.html.mode` (`'fragment'`) and
 * `formats.html.includeMetadata` (`false`) take their versioned defaults
 * when omitted.
 */
export class HtmlProfileExporter implements ProfileExporter {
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
		const htmlOptions = canonicalOptions.formats?.html;
		const mode = htmlOptions?.mode ?? "fragment";
		const includeMetadata = htmlOptions?.includeMetadata ?? false;

		const rendered = serializeHtmlFragment(profile);
		const diagnostics = [...rendered.diagnostics];
		let output = rendered.output;
		if (mode === "document") {
			const head = includeMetadata ? renderHead(profile) : "";
			output = `<!DOCTYPE html><html><head>${head}</head><body>${output}</body></html>`;
		} else if (includeMetadata) {
			diagnostics.push(METADATA_REQUIRES_DOCUMENT_MODE);
		}

		if (
			rendered.degradations.length > 0 &&
			canonicalOptions.common?.failurePolicy === "fail"
		) {
			return createExportFailure({
				mediaType: MEDIA_TYPE,
				diagnostics,
				capabilities: rendered.capabilities,
			});
		}
		if (rendered.degradations.length > 0) {
			return createExportLossy({
				output,
				mediaType: MEDIA_TYPE,
				diagnostics,
				capabilities: rendered.capabilities,
				degradations: rendered.degradations,
			});
		}
		return createExportSuccess({
			output,
			mediaType: MEDIA_TYPE,
			diagnostics,
			capabilities: rendered.capabilities,
		});
	}
}
