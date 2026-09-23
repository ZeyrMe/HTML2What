/**
 * RFC-5102 Story C production wiring — normalized HTML → validated Profile
 * → built-in registry markdown exporter.
 *
 * This is the DOM-facing legacy markdown bridge: it routes the public
 * `markdown` / `separateMarkdown` response paths through the Profile
 * boundary. Since RFC-6101 Story A the canonicalize → validate half lives
 * in the generic builder `build-content.ts` (also used by the hard-fork
 * `read` path); this module only adds the legacy flavor: registry export
 * (`markdown`) plus the legacy post-processing and inline-token
 * restoration policies.
 *
 * Module constraints: DOM-facing via the injected `Document`; may depend on
 * `stages/normalize` and `exporters/registry` — never the reverse. The
 * exporter itself stays DOM-free.
 *
 * Error policy mirrors the legacy path: markdown conversion never throws
 * and never blocks the response; on a validation/export failure the
 * markdown field falls back to the empty string (observable, testable,
 * never a partial or fabricated document).
 */

import {
	buildValidatedContentProfile,
	type ProfileMarkdownMetadataInput
} from './build-content';
import {
	BUILT_IN_EXPORTER_REGISTRY,
	runRegisteredExporter
} from '../../exporters/registry';

export {
	buildValidatedContentProfile,
	type ContentProfileBuildResult
} from './build-content';
export type { ProfileMarkdownMetadataInput } from './build-content';

/**
 * Structural alias over the standard lib.dom surface: this module never
 * imports concrete DOM implementations and stays portable across
 * linkedom/JSDOM/happy-dom and the browser.
 */
type BridgeDocument = Document;

/** Legacy blank quoted-line run (see `src/markdown.ts`). */
const BLANK_QUOTE_LINE_RUN = /^([ \t]*>[ \t>]*)(?:\n[ \t]*>[ \t>]*)+$/gm;

/** Restore protected bridge tokens in the rendered markdown. */
function restoreInlineTokens(markdown: string, restorations: ReadonlyMap<string, string>): string {
	let output = markdown;
	for (const [token, html] of restorations) {
		output = output.split(token).join(html);
	}
	return output;
}

/**
 * Legacy post-processing policies applied to the rendered markdown so the
 * Profile path keeps the legacy flavor's final normalization: leading title
 * heading removal, empty-link removal, exclamation/image spacing, blank-line
 * collapsing and blank quote-line run collapsing. Pure string functions.
 */
function applyLegacyPostProcessing(
	markdown: string,
	inlineRestorations: ReadonlyMap<string, string> = new Map()
): string {
	let output = markdown;
	const titleMatch = output.match(/^# .+\n+/);
	if (titleMatch !== null) {
		output = output.slice(titleMatch[0].length);
	}
	output = output.replace(/\n*(?<!!)\[]\([^)]+\)\n*/g, '');
	output = output.replace(/!(?=!\[|\[!\[)/g, '! ');
	// The legacy equation-table path emits adjacent display equations without
	// an empty paragraph between them. Profile block joining inserts one blank
	// line for every pair, so collapse only a fence immediately followed by
	// another display fence.
	output = output.replace(/(\$\$\n[\s\S]*?\n\$\$)\n\n(?=\$\$)/g, '$1\n');
	// A loose inline MathJax run is followed directly by its display equation
	// in the legacy renderer; its restored leading-space marker identifies this
	// narrow boundary without changing ordinary inline math paragraphs.
	output = output.replace(/^(%%DEFMATHJAX-SPACE-\d+-TOKEN%%[^\n]*)\n\n(?=\$\$)/gm, '$1\n');
	output = output.replace(/(  \n) (?=\*\*)/g, '$1');
	// Turndown keeps a following image directly adjacent to a fenced code
	// block; the Profile block joiner emits one extra blank line for this
	// narrow pair, so normalize only that legacy-specific sequence.
	output = output.replace(/(```[^\n]*\n[\s\S]*?```)(?:\n\n)(!\[)/g, '$1\n$2');
	output = output.replace(/\n{3,}/g, '\n\n');
	// Legacy list items keep a following fenced code block adjacent; only
	// remove the separator when the preceding line is an ordered-list item.
	output = output.replace(/^([ \t]*\d+\.\s+[^\n]*)\n\n(?=[ \t]*```[^\n]*\n)/gm, '$1\n');
	output = output.replace(BLANK_QUOTE_LINE_RUN, '$1');
	output = output.replace(/(%%DEFLAYOUT-BREAK-\d+-TOKEN%%) (?=\*\*)/g, '$1');
	output = restoreInlineTokens(output, inlineRestorations);
	return output.trim();
}

/**
 * Convert one normalized HTML string into legacy-flavor markdown through the
 * Profile boundary (canonicalize → validate → registry export). `doc` is any
 * standard `Document` implementation used only to parse the private tree.
 */
export function renderMarkdownThroughProfile(
	doc: BridgeDocument,
	contentHtml: string,
	metadata?: ProfileMarkdownMetadataInput
): string {
	const built = buildValidatedContentProfile(doc, contentHtml, metadata);
	if (built.status !== 'success') return '';
	const outcome = runRegisteredExporter(
		BUILT_IN_EXPORTER_REGISTRY,
		built.profile,
		'markdown'
	);
	if (outcome.status === 'failure') return '';
	return applyLegacyPostProcessing(outcome.output, built.inlineRestorations);
}
