/**
 * RFC-5201 Story B — the built-in exporter capability matrix.
 *
 * One reviewed, pure-data claim table for the six built-in format families
 * (`markdown` = the legacy Markdown exporter, plus CommonMark, GFM,
 * Obsidian, HTML and plain text) over the full registered behavior set.
 * The table is keyed by Profile kind (the middle segment of the behavior id,
 * e.g. `codeBlock` in `behavior.codeBlock.default`); the builder combines
 * it with the behavior ids and fixture references injected by the caller,
 * so behavior ids, fixtures and claims never drift into hand-written
 * duplicates.
 *
 * Rules enforced by the builder (fail-closed, build time):
 * - every injected behavior id must have a claim for **every** capability
 *   format — a new behavior without matrix entries aborts the build;
 * - every claim in the table must be used by at least one behavior — a
 *   stale entry (e.g. after a kind rename) aborts the build;
 * - the produced descriptors go through {@link createCapabilityRegistry},
 * so every Story A invariant applies (non-empty fallback with readable
 * summary, non-empty loss details on `approximate`/`unsupported`, real
 * `tests/fixtures/**.html` refs, no duplicate keys, deep freeze).
 *
 * Module constraints (same as `types.ts`): DOM-free, filesystem-free,
 * host-global-free; only runtime imports from sibling modules inside
 * `exporters/capabilities`. The behavior registry itself is never imported
 * here — the composition lives in `src/exporter-capabilities.ts`, outside
 * the exporter module boundary.
 */

import { CAPABILITY_FORMATS } from './formats';
import type { CapabilityFormat } from './formats';
import {
	createCapabilityRegistry,
	type CapabilityRegistry,
	type CapabilityRegistryIssue,
} from './registry';
import type { CapabilityDescriptor } from './types';
import type { ExporterCapabilityLevel } from '../contracts';
import type { BehaviorFallbackStrategy } from '../../profile/behaviors/types';

/** One reviewed claim: how one format renders behaviors of one Profile kind. */
export interface CapabilityFormatClaim {
	/** Rendering level for the kind in this format. */
	readonly level: ExporterCapabilityLevel;
	/** Declared fallback strategy (closed RFC-3201 set). */
	readonly fallbackStrategy: BehaviorFallbackStrategy;
	/** One-sentence readable rationale for the fallback. */
	readonly fallbackSummary: string;
	/** Loss details; must be empty for `exact`, non-empty otherwise. */
	readonly lossDetails: readonly string[];
}

/** Claims of one format, keyed by Profile kind. */
export type KindClaims = Readonly<Record<string, CapabilityFormatClaim>>;

/** One behavior seed injected by the composition module. */
export interface BuiltinBehaviorSeed {
	readonly id: string;
	readonly fixtureRefs: readonly string[];
}

/** Coverage issue of the built-in matrix build (codes are Story B additions). */
export type BuiltinMatrixIssueCode = 'missing-format-claim' | 'unused-claim-kind' | 'invalid-seed';

export interface BuiltinMatrixIssue {
	readonly code: BuiltinMatrixIssueCode;
	readonly message: string;
}

export type BuiltinMatrixResult =
	| { readonly ok: true; readonly registry: CapabilityRegistry }
	| { readonly ok: false; readonly issues: readonly (BuiltinMatrixIssue | CapabilityRegistryIssue)[] };

// Claim helpers keep the six tables readable without loosening the schema:
// `exact` claims never carry loss details, degraded claims always do.
function exact(fallbackStrategy: BehaviorFallbackStrategy, fallbackSummary: string): CapabilityFormatClaim {
	return { level: 'exact', fallbackStrategy, fallbackSummary, lossDetails: [] };
}

function degraded(
	level: 'approximate' | 'unsupported',
	fallbackStrategy: BehaviorFallbackStrategy,
	fallbackSummary: string,
	lossDetails: readonly string[]
): CapabilityFormatClaim {
	return { level, fallbackStrategy, fallbackSummary, lossDetails };
}

/**
 * The reviewed claim table: `markdown` is the legacy Markdown exporter
 * (fenced/indented code, pipe-free legacy tables via HTML, GFM-style
 * strikethrough and footnote pass-through of the legacy renderer).
 */
export const BUILTIN_CAPABILITY_CLAIMS: Readonly<Record<CapabilityFormat, KindClaims>> = {
	// --- legacy Markdown exporter (`markdown`) -----------------------------
	markdown: {
		heading: exact('plain-text', 'If native heading rendering is unavailable, the collapsed heading text is emitted as a plain paragraph line.'),
		paragraph: exact('plain-text', 'Paragraphs degrade to their collapsed inline text separated by blank lines.'),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; with no structural rendering left, all children degrade to plain text.'),
		unknownBlock: degraded('approximate', 'html-passthrough', 'Unknown block markup is passed through as raw HTML so the content stays inspectable.', ['Unknown block markup is emitted as raw HTML, which strict Markdown consumers may reject or re-escape.']),
		unknownInline: degraded('approximate', 'html-passthrough', 'Unknown inline markup is passed through as raw inline HTML.', ['Unknown inline markup survives only as raw HTML and loses any Profile-level semantics it carried.']),
		blockquote: exact('plain-text', 'Blockquotes degrade to their inner content as indented plain text.'),
		list: exact('plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.'),
		listItem: exact('plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.'),
		codeBlock: exact('plain-text', 'Code blocks degrade to their raw code text without a fence or language tag.'),
		mathBlock: exact('plain-text', 'If native $$ display math cannot be emitted, the TeX source is rendered as plain text.'),
		table: exact('plain-text', 'If native pipe-table rendering is unavailable, cells degrade to tab-separated plain text rows.'),
		figure: degraded('approximate', 'plain-text', 'Figures degrade to the media followed by the caption as plain text.', ['Figure grouping and the caption/media association are lost.']),
		callout: exact('plain-text', 'If the native quoted `> [!kind]` callout cannot be emitted, title and body degrade to plain text.'),
		thematicBreak: exact('plain-text', 'Thematic breaks degrade to a plain separator line of dashes.'),
		emphasis: exact('plain-text', 'Emphasis degrades to the plain text without the emphasis marker.'),
		strong: exact('plain-text', 'Strong emphasis degrades to the plain text without the strength marker.'),
		delete: exact('plain-text', 'Deletions degrade to their plain text without the strikethrough marker.'),
		subscript: exact('plain-text', 'If the native `~…~` subscript output cannot be emitted, the children degrade to their collapsed text at baseline level.'),
		superscript: exact('plain-text', 'If the native `^…^` superscript output cannot be emitted, the children degrade to their collapsed text at baseline level.'),
		codeInline: exact('plain-text', 'Inline code degrades to its content as plain text.'),
		mathInline: exact('plain-text', 'If native $ inline math cannot be emitted, the TeX source is rendered as plain text.'),
		link: exact('plain-text', 'Links degrade to their link text followed by the URL in parentheses.'),
		image: exact('plain-text', 'Images degrade to their alt text, or the title text if alt is empty.'),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: exact('plain-text', 'If the native `[^reference]` output cannot be emitted, the reference degrades to bracketed plain text; an unresolved reference still emits the raw reference plus a stable diagnostic.'),
		media: degraded('approximate', 'plain-text', 'Videos degrade to a link to the first admissible source URL.', ['The video player, alternative sources, poster and controls evidence are lost.']),
	},

	// --- CommonMark ---------------------------------------------------------
	commonmark: {
		heading: exact('plain-text', 'If native heading rendering is unavailable, the collapsed heading text is emitted as a plain paragraph line.'),
		paragraph: exact('plain-text', 'Paragraphs degrade to their collapsed inline text separated by blank lines.'),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; with no structural rendering left, all children degrade to plain text.'),
		unknownBlock: degraded('approximate', 'html-passthrough', 'Unknown block markup is passed through as a raw HTML block, which CommonMark explicitly allows.', ['Raw HTML blocks are outside the CommonMark guarantee and render inconsistently across consumers.']),
		unknownInline: degraded('approximate', 'html-passthrough', 'Unknown inline markup is passed through as raw inline HTML.', ['Unknown inline markup survives only as raw HTML and loses any Profile-level semantics it carried.']),
		blockquote: exact('plain-text', 'Blockquotes degrade to their inner content as indented plain text.'),
		list: exact('plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.'),
		listItem: exact('plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.'),
		codeBlock: exact('plain-text', 'Code blocks degrade to their raw code text without a fence or language tag.'),
		mathBlock: degraded('unsupported', 'html-passthrough', 'CommonMark defines no math syntax, so block math is emitted as a raw HTML block that keeps the rendered output.', ['No native math representation exists; the claim depends on the consumer rendering the raw HTML.']),
		table: degraded('unsupported', 'html-passthrough', 'Tables are not part of the CommonMark spec, so they are emitted as raw HTML blocks.', ['No native table representation exists; pipe tables would be CommonMark-incompatible output.']),
		figure: degraded('approximate', 'plain-text', 'Figures degrade to the media followed by the caption as plain text.', ['Figure grouping and the caption/media association are lost.']),
		callout: degraded('approximate', 'plain-text', 'Callouts degrade to a blockquote with the title as bold text.', ['Callout type, folding state and custom titles are lost; only title and body text survive.']),
		thematicBreak: exact('plain-text', 'Thematic breaks degrade to a plain separator line of dashes.'),
		emphasis: exact('plain-text', 'Emphasis degrades to the plain text without the emphasis marker.'),
		strong: exact('plain-text', 'Strong emphasis degrades to the plain text without the strength marker.'),
		delete: degraded('unsupported', 'plain-text', 'CommonMark has no strikethrough syntax, so deleted text is emitted as plain text.', ['Deletion semantics are lost; the removed content looks like regular text.']),
		subscript: degraded('unsupported', 'html-passthrough', 'CommonMark defines no subscript syntax, so subscripts are emitted as raw inline HTML.', ['No native subscript representation exists; the claim depends on the consumer rendering the raw HTML.']),
		superscript: degraded('unsupported', 'html-passthrough', 'CommonMark defines no superscript syntax, so superscripts are emitted as raw inline HTML.', ['No native superscript representation exists; the claim depends on the consumer rendering the raw HTML.']),
		codeInline: exact('plain-text', 'Inline code degrades to its content as plain text.'),
		mathInline: degraded('unsupported', 'html-passthrough', 'CommonMark defines no inline math syntax, so inline math is emitted as raw inline HTML.', ['No native inline math representation exists; the claim depends on the consumer rendering the raw HTML.']),
		link: exact('plain-text', 'Links degrade to their link text followed by the URL in parentheses.'),
		image: exact('plain-text', 'Images degrade to their alt text, or the title text if alt is empty.'),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: degraded('unsupported', 'plain-text', 'CommonMark has no footnote syntax, so references degrade to bracketed plain text.', ['The reference/definition link is lost and the bracketed number becomes ordinary text.']),
		media: degraded('approximate', 'plain-text', 'Videos degrade to a link to the first admissible source URL.', ['The video player, alternative sources, poster and controls evidence are lost.']),
	},

	// --- GitHub Flavored Markdown -------------------------------------------
	gfm: {
		heading: exact('plain-text', 'If native heading rendering is unavailable, the collapsed heading text is emitted as a plain paragraph line.'),
		paragraph: exact('plain-text', 'Paragraphs degrade to their collapsed inline text separated by blank lines.'),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; with no structural rendering left, all children degrade to plain text.'),
		unknownBlock: degraded('approximate', 'html-passthrough', 'Unknown block markup is passed through as a raw HTML block, which GFM allows.', ['Raw HTML blocks render inconsistently across GFM consumers.']),
		unknownInline: degraded('approximate', 'html-passthrough', 'Unknown inline markup is passed through as raw inline HTML.', ['Unknown inline markup survives only as raw HTML and loses any Profile-level semantics it carried.']),
		blockquote: exact('plain-text', 'Blockquotes degrade to their inner content as indented plain text.'),
		list: exact('plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.'),
		listItem: exact('plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.'),
		codeBlock: exact('plain-text', 'Code blocks degrade to their raw code text without a fence or language tag.'),
		mathBlock: degraded('unsupported', 'html-passthrough', 'GFM has no math syntax, so block math is emitted as a raw HTML block that keeps the rendered output.', ['No native math representation exists; the claim depends on the consumer rendering the raw HTML.']),
		table: degraded('approximate', 'html-passthrough', 'Tables with spans are passed through as raw HTML; simple tables use pipe syntax.', ['colspan/rowspan and header-scope semantics are lost when a table is converted to pipe syntax.']),
		figure: degraded('approximate', 'plain-text', 'Figures degrade to the media followed by the caption as plain text.', ['Figure grouping and the caption/media association are lost.']),
		callout: degraded('approximate', 'plain-text', 'Callouts degrade to a GFM alert when the type maps, otherwise to a plain blockquote with a bold title.', ['Alert types are limited to the GFM closed set; folding state and custom icons are lost.']),
		thematicBreak: exact('plain-text', 'Thematic breaks degrade to a plain separator line of dashes.'),
		emphasis: exact('plain-text', 'Emphasis degrades to the plain text without the emphasis marker.'),
		strong: exact('plain-text', 'Strong emphasis degrades to the plain text without the strength marker.'),
		delete: exact('plain-text', 'Deletions degrade to their plain text without the strikethrough marker.'),
		subscript: degraded('unsupported', 'html-passthrough', 'The GFM spec defines no subscript syntax, so subscripts are emitted as raw inline HTML that GitHub renders.', ['No native subscript representation exists in the spec; rendering depends on the consumer allowing the raw HTML.']),
		superscript: degraded('unsupported', 'html-passthrough', 'The GFM spec defines no superscript syntax, so superscripts are emitted as raw inline HTML that GitHub renders.', ['No native superscript representation exists in the spec; rendering depends on the consumer allowing the raw HTML.']),
		codeInline: exact('plain-text', 'Inline code degrades to its content as plain text.'),
		mathInline: degraded('unsupported', 'html-passthrough', 'GFM has no inline math syntax, so inline math is emitted as raw inline HTML.', ['No native inline math representation exists; the claim depends on the consumer rendering the raw HTML.']),
		link: exact('plain-text', 'Links degrade to their link text followed by the URL in parentheses.'),
		image: exact('plain-text', 'Images degrade to their alt text, or the title text if alt is empty.'),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: degraded('approximate', 'plain-text', 'Footnote references degrade to bracketed numbers in plain text.', ['Footnotes are a GitHub extension beyond the GFM spec, so rendering and numbering vary across consumers.']),
		media: degraded('approximate', 'plain-text', 'Videos degrade to a link to the first admissible source URL.', ['The video player, alternative sources, poster and controls evidence are lost.']),
	},

	// --- Obsidian Markdown ---------------------------------------------------
	obsidian: {
		heading: exact('plain-text', 'If native heading rendering is unavailable, the collapsed heading text is emitted as a plain paragraph line.'),
		paragraph: exact('plain-text', 'Paragraphs degrade to their collapsed inline text separated by blank lines.'),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; with no structural rendering left, all children degrade to plain text.'),
		unknownBlock: degraded('approximate', 'html-passthrough', 'Unknown block markup is passed through as raw HTML, which Obsidian renders.', ['Raw HTML blocks lose Profile semantics and any Obsidian-specific rendering is not guaranteed.']),
		unknownInline: degraded('approximate', 'html-passthrough', 'Unknown inline markup is passed through as raw inline HTML.', ['Unknown inline markup survives only as raw HTML and loses any Profile-level semantics it carried.']),
		blockquote: exact('plain-text', 'Blockquotes degrade to their inner content as indented plain text.'),
		list: exact('plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.'),
		listItem: exact('plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.'),
		codeBlock: exact('plain-text', 'Code blocks degrade to their raw code text without a fence or language tag.'),
		mathBlock: degraded('approximate', 'plain-text', 'Block math degrades to the TeX source between $$ fences, which Obsidian re-renders.', ['Layout-only annotations (line breaks, numbering) may shift when only the TeX source survives.']),
		table: degraded('approximate', 'html-passthrough', 'Tables with spans are passed through as raw HTML; simple tables use pipe syntax.', ['colspan/rowspan and header-scope semantics are lost when a table is converted to pipe syntax.']),
		figure: degraded('approximate', 'plain-text', 'Figures degrade to an embedded image or note link followed by the caption as plain text.', ['Figure grouping and the caption/media association are lost.']),
		callout: exact('plain-text', 'Callouts degrade to a blockquote with the title as bold text if native callout syntax cannot be emitted.'),
		thematicBreak: exact('plain-text', 'Thematic breaks degrade to a plain separator line of dashes.'),
		emphasis: exact('plain-text', 'Emphasis degrades to the plain text without the emphasis marker.'),
		strong: exact('plain-text', 'Strong emphasis degrades to the plain text without the strength marker.'),
		delete: exact('plain-text', 'Deletions degrade to their plain text without the strikethrough marker.'),
		subscript: exact('plain-text', 'Subscripts render natively between ~ markers; if that cannot be emitted, the children degrade to their collapsed text at baseline level.'),
		superscript: exact('plain-text', 'Superscripts render natively between ^ markers; if that cannot be emitted, the children degrade to their collapsed text at baseline level.'),
		codeInline: exact('plain-text', 'Inline code degrades to its content as plain text.'),
		mathInline: degraded('approximate', 'plain-text', 'Inline math degrades to the TeX source between $ markers, which Obsidian re-renders.', ['Whitespace normalization inside the TeX source can change how Obsidian re-renders the math.']),
		link: exact('plain-text', 'Links degrade to their link text followed by the URL in parentheses.'),
		image: exact('plain-text', 'Images degrade to their alt text, or the note-embedded filename if alt is empty.'),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: degraded('approximate', 'plain-text', 'Footnote references degrade to bracketed numbers in plain text.', ['Inline and repeated footnote forms collapse to numbered references, which can renumber the definitions.']),
		media: degraded('approximate', 'plain-text', 'Videos degrade to a link to the first admissible source URL.', ['The video player, alternative sources, poster and controls evidence are lost.']),
	},

	// --- HTML ----------------------------------------------------------------
	html: {
		heading: exact('plain-text', 'If native heading rendering is unavailable, the collapsed heading text is emitted as a plain paragraph.'),
		paragraph: exact('plain-text', 'Paragraphs degrade to their collapsed inline text separated by blank lines.'),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; with no structural rendering left, all children degrade to plain text.'),
		unknownBlock: exact('html-passthrough', 'Unknown block markup is already HTML, so the sanitized markup is re-emitted as-is.'),
		unknownInline: exact('html-passthrough', 'Unknown inline markup is already HTML, so the sanitized markup is re-emitted as-is.'),
		blockquote: exact('plain-text', 'Blockquotes degrade to their inner content as indented plain text.'),
		list: exact('plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.'),
		listItem: exact('plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.'),
		codeBlock: exact('plain-text', 'Code blocks degrade to their raw code text without a pre/code wrapper.'),
		mathBlock: degraded('approximate', 'html-passthrough', 'Block math is re-emitted as the sanitized rendered KaTeX HTML.', ['The TeX source annotation is not guaranteed to round-trip through the sanitized rendered HTML.']),
		table: exact('html-passthrough', 'Tables degrade to a plain grid of cell text if native table markup cannot be emitted.'),
		figure: exact('plain-text', 'Figures degrade to the media followed by the caption as plain text.'),
		callout: exact('plain-text', 'Callouts degrade to an aside with title and body text if native callout markup cannot be emitted.'),
		thematicBreak: exact('plain-text', 'Thematic breaks degrade to a plain separator line of dashes.'),
		emphasis: exact('plain-text', 'Emphasis degrades to the plain text without the emphasis marker.'),
		strong: exact('plain-text', 'Strong emphasis degrades to the plain text without the strength marker.'),
		delete: exact('plain-text', 'Deletions degrade to their plain text without the strikethrough marker.'),
		subscript: exact('html-passthrough', 'Subscripts are emitted natively as sanitized <sub> elements.'),
		superscript: exact('html-passthrough', 'Superscripts are emitted natively as sanitized <sup> elements.'),
		codeInline: exact('plain-text', 'Inline code degrades to its content as plain text.'),
		mathInline: degraded('approximate', 'html-passthrough', 'Inline math is re-emitted as the sanitized rendered KaTeX HTML.', ['The TeX source annotation is not guaranteed to round-trip through the sanitized rendered HTML.']),
		link: exact('plain-text', 'Links degrade to their link text followed by the URL in parentheses.'),
		image: exact('plain-text', 'Images degrade to their alt text, or the title text if alt is empty.'),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: exact('plain-text', 'Footnote references degrade to a bracketed number in plain text.'),
		media: exact('html-passthrough', 'Videos are re-emitted as a sanitized <video> element with whitelisted source, poster and controls attributes.'),
	},

	// --- plain text ----------------------------------------------------------
	plain: {
		heading: degraded('approximate', 'plain-text', 'Headings degrade to their collapsed text as a standalone line.', ['The heading level and any anchor or permalink semantics are lost.']),
		paragraph: degraded('approximate', 'plain-text', 'Paragraphs degrade to their collapsed text separated by blank lines.', ['No structural markup survives; only the text content and paragraph separation remain.']),
		text: exact('plain-text', 'Text runs are always emittable as-is.'),
		document: exact('plain-text', 'The document container emits its children in order; plain text is already the terminal representation.'),
		unknownBlock: degraded('approximate', 'plain-text', 'Unknown block markup degrades to its collapsed text content.', ['All markup and Profile-level semantics of the unknown block are lost.']),
		unknownInline: degraded('approximate', 'plain-text', 'Unknown inline markup degrades to its collapsed text content.', ['All markup and Profile-level semantics of the unknown inline node are lost.']),
		blockquote: degraded('approximate', 'plain-text', 'Blockquotes degrade to their inner text, optionally prefixed with a quote marker.', ['The attribution level of nested quotes cannot be distinguished reliably.']),
		list: degraded('approximate', 'plain-text', 'Lists degrade to bullet/number prefixes followed by plain item text.', ['List nesting depth beyond simple indentation is hard to distinguish from wrapped text.']),
		listItem: degraded('approximate', 'plain-text', 'List items degrade to a bullet or number prefix plus their collapsed text.', ['Task-list checkboxes and other item-level annotations are lost.']),
		codeBlock: degraded('approximate', 'plain-text', 'Code blocks degrade to their raw code text as an indented block.', ['The language tag and the code/non-code boundary beyond indentation are lost.']),
		mathBlock: degraded('unsupported', 'plain-text', 'Plain text cannot represent math, so block math degrades to its collapsed text content.', ['The formula structure is lost; only residual text inside the math markup survives.']),
		table: degraded('unsupported', 'plain-text', 'Plain text cannot represent tables, so tables degrade to cell text joined row by row.', ['Column alignment, headers and cell correspondence are lost.']),
		figure: degraded('approximate', 'plain-text', 'Figures degrade to the caption text on its own line.', ['The media itself and the caption/media association are lost.']),
		callout: degraded('approximate', 'plain-text', 'Callouts degrade to their title and body text with no further marker.', ['The callout type, folding state and visual grouping are lost.']),
		thematicBreak: degraded('approximate', 'plain-text', 'Thematic breaks degrade to a separator line of dashes.', ['A dash line is a convention, not a structural representation.']),
		emphasis: degraded('approximate', 'plain-text', 'Emphasis degrades to its plain text.', ['The emphasis distinction is lost.']),
		strong: degraded('approximate', 'plain-text', 'Strong emphasis degrades to its plain text.', ['The strength distinction is lost.']),
		delete: degraded('approximate', 'plain-text', 'Deletions degrade to their plain text.', ['Deletion semantics are lost; removed content looks like regular text.']),
		subscript: degraded('approximate', 'plain-text', 'Plain text cannot represent subscript shifts, so the children degrade to their collapsed text.', ['The baseline shift is lost; the subscripted content looks like regular text.']),
		superscript: degraded('approximate', 'plain-text', 'Plain text cannot represent superscript shifts, so the children degrade to their collapsed text.', ['The baseline shift is lost; the superscripted content looks like regular text.']),
		codeInline: degraded('approximate', 'plain-text', 'Inline code degrades to its content as plain text.', ['The code/text boundary is lost.']),
		mathInline: degraded('unsupported', 'plain-text', 'Plain text cannot represent inline math, so it degrades to its collapsed text content.', ['The formula structure is lost; only residual text inside the math markup survives.']),
		link: degraded('approximate', 'plain-text', 'Links degrade to their link text followed by the URL in parentheses.', ['Link titles and reference-style definitions are lost.']),
		image: degraded('unsupported', 'plain-text', 'Plain text cannot embed images, so images degrade to their alt text.', ['The image itself is lost; only the alt text (if any) survives.']),
		break: exact('plain-text', 'Line breaks degrade to a literal newline inside the paragraph text.'),
		footnoteRef: degraded('approximate', 'plain-text', 'Footnote references degrade to a bracketed number in plain text.', ['The reference/definition link is lost and the bracketed number becomes ordinary text.']),
		media: degraded('unsupported', 'plain-text', 'Plain text cannot embed video, so media degrades to a bracketed reference to the first source URL.', ['The video itself, alternative sources, poster and controls are lost; only the first source URL survives.']),
	},
};

/** Extract the Profile kind (middle segment) from a behavior id. */
function kindOfBehaviorId(behaviorId: string): string | undefined {
	const segments = behaviorId.split('.');
	const kind = segments[1];
	return segments.length === 3 && kind !== undefined && kind.length > 0 ? kind : undefined;
}

/**
 * Build the built-in capability matrix from injected behavior seeds.
 * Fail-closed: a behavior without claims for every format, a stale claim
 * kind, an invalid seed, or any Story A descriptor issue aborts the build
 * with the full deterministic issue list and no registry is produced.
 */
export function buildBuiltinCapabilityMatrix(
	seeds: readonly BuiltinBehaviorSeed[]
): BuiltinMatrixResult {
	const issues: (BuiltinMatrixIssue | CapabilityRegistryIssue)[] = [];
	const usedKinds = new Set<string>();
	const descriptors: CapabilityDescriptor[] = [];

	for (const seed of seeds) {
		const seedRecord: BuiltinBehaviorSeed | undefined =
			seed !== null && typeof seed === 'object' ? seed : undefined;
		const seedId = seedRecord !== undefined ? seedRecord.id : '';
		if (
			seedRecord === undefined ||
			seedId.length === 0 ||
			!Array.isArray(seedRecord.fixtureRefs) ||
			seedRecord.fixtureRefs.length === 0
		) {
			issues.push({
				code: 'invalid-seed',
				message: `Behavior seed '${seedId}' must carry a non-empty id and fixture refs.`,
			});
			continue;
		}
		const kind = kindOfBehaviorId(seedId);
		if (kind === undefined) {
			issues.push({
				code: 'invalid-seed',
				message: `Behavior seed '${seed.id}' does not follow behavior.<kind>.<name>.`,
			});
			continue;
		}
		usedKinds.add(kind);
		for (const format of CAPABILITY_FORMATS) {
			const claim = BUILTIN_CAPABILITY_CLAIMS[format]?.[kind];
			if (claim === undefined) {
				issues.push({
					code: 'missing-format-claim',
					message: `Behavior '${seed.id}' (kind '${kind}') has no '${format}' claim in the built-in matrix.`,
				});
				continue;
			}
			descriptors.push({
				format,
				behaviorId: seed.id,
				level: claim.level,
				granularity: 'behavior',
				fallback: { strategy: claim.fallbackStrategy, summary: claim.fallbackSummary },
				lossDetails: [...claim.lossDetails],
				fixtureRefs: [...seed.fixtureRefs],
			});
		}
	}

	for (const format of CAPABILITY_FORMATS) {
		const claims = BUILTIN_CAPABILITY_CLAIMS[format];
		for (const kind of Object.keys(claims)) {
			if (!usedKinds.has(kind)) {
				issues.push({
					code: 'unused-claim-kind',
					message: `Claim kind '${kind}' for format '${format}' matches no injected behavior id; the table is stale.`,
				});
			}
		}
	}

	if (issues.length > 0) {
		return { ok: false, issues: Object.freeze(issues) };
	}

	const result = createCapabilityRegistry(descriptors, {
		knownBehaviorIds: seeds.map((seed) => seed.id),
	});
	if (!result.ok) {
		return { ok: false, issues: result.issues };
	}
	return { ok: true, registry: result.registry };
}

/**
 * Throwing convenience wrapper: builds the built-in matrix or throws a
 * `RangeError` carrying every issue. Intended for module-load, build-time
 * registration where an incomplete matrix is a programming error.
 */
export function assertBuiltinCapabilityMatrix(
	seeds: readonly BuiltinBehaviorSeed[]
): CapabilityRegistry {
	const result = buildBuiltinCapabilityMatrix(seeds);
	if (!result.ok) {
		const rendered = result.issues.map((issue) => `[${issue.code}] ${issue.message}`).join('\n');
		throw new RangeError(`built-in capability matrix validation failed:\n${rendered}`);
	}
	return result.registry;
}
