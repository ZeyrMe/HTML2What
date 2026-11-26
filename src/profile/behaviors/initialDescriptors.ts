/**
 * RFC-3201 Story B — initial behavior coverage for the full Profile kind set.
 *
 * One behavior descriptor per {@link ProfileNodeKind} member of the RFC-3101
 * initial closed set (24 kinds). The `text`, `paragraph` and `heading`
 * entries stay in `registry.ts` (Story A, stable ids, unchanged semantics);
 * this module adds the remaining 21 entries, each with the reserved stable id
 * `behavior.<kind>.default`.
 *
 * Module constraints (same as `types.ts`):
 * - DOM-free, pure data, no filesystem/network/handler/rule/exporter
 *   imports; type-only dependency on `../nodes`.
 * - Descriptors are reviewed contract data: fixture references point at
 *   existing `tests/fixtures/*.html` corpus files chosen by node semantics,
 *   evidence codes and summaries are stable human-reviewed strings.
 */

import type { ProfileNodeKind } from '../nodes';
import type { BehaviorDescriptor } from './types';

/** The Story B additions beyond the Story A minimal set (21 entries). */
export const INITIAL_ADDITIONAL_BEHAVIOR_DESCRIPTORS: readonly BehaviorDescriptor[] = [
	{
		id: 'behavior.document.default',
		profileKind: 'document',
		inputEvidence: { evidence: ['element:body', 'element:article'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['article', 'body', 'main'],
			summary: 'Root content container the pipeline selects as the extracted main content.',
		},
		astProjection: {
			roles: ['rootContainer'],
			summary: 'Root node of the Profile content tree holding the widest node union.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters always receive a document root; degradation collapses to the concatenated text of its children.',
		},
		fixtureRefs: ['tests/fixtures/general--stephango.com-buy-wisely.html'],
	},
	{
		id: 'behavior.unknownBlock.default',
		profileKind: 'unknownBlock',
		inputEvidence: { evidence: ['downgrade:unsupported-element'] },
		allowedFields: ['children', 'reason'],
		htmlProjection: {
			elements: ['unknown-blocks'],
			summary: 'Any block-level element outside the closed set, preserved as a defined degradation.',
		},
		astProjection: {
			roles: ['blockContainer', 'degradation'],
			summary: 'Degradation block node carrying a stable reason code and the preserved subtree.',
		},
		fallback: {
			strategy: 'html-passthrough',
			summary: 'Unknown blocks emit their preserved HTML projection so no content is silently lost.',
		},
		fixtureRefs: ['tests/fixtures/issues--span-with-block-children-and-schema.html'],
	},
	{
		id: 'behavior.unknownInline.default',
		profileKind: 'unknownInline',
		inputEvidence: { evidence: ['downgrade:unsupported-inline'] },
		allowedFields: ['children', 'reason'],
		htmlProjection: {
			elements: ['span', 'unknown-inline'],
			summary: 'Any inline-level element outside the closed set, preserved as a defined degradation.',
		},
		astProjection: {
			roles: ['degradation', 'inlineContainer'],
			summary: 'Degradation inline node carrying a stable reason code and the preserved subtree.',
		},
		fallback: {
			strategy: 'html-passthrough',
			summary: 'Unknown inline nodes emit their preserved HTML projection so no content is silently lost.',
		},
		fixtureRefs: ['tests/fixtures/elements--farsi-zwnj.html'],
	},
	{
		id: 'behavior.blockquote.default',
		profileKind: 'blockquote',
		inputEvidence: { evidence: ['element:blockquote'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['blockquote'],
			summary: 'Quoted block sections containing block-level content.',
		},
		astProjection: {
			roles: ['blockContainer'],
			summary: 'Quoted block node whose children are the closed block set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without blockquote support emit the collapsed text of the quoted children.',
		},
		fixtureRefs: ['tests/fixtures/general--cp4space-jordan-algebra.html'],
	},
	{
		id: 'behavior.list.default',
		profileKind: 'list',
		inputEvidence: { evidence: ['element:ol', 'element:ul'] },
		allowedFields: ['items', 'ordered', 'start'],
		htmlProjection: {
			elements: ['ol', 'ul'],
			summary: 'Ordered and unordered list elements containing list items.',
		},
		astProjection: {
			roles: ['blockContainer', 'list'],
			summary: 'List block node with an ordered flag and an item list restricted to listItem children.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without list support emit each item as a collapsed text line.',
		},
		fixtureRefs: ['tests/fixtures/content-patterns--heading-introduced-list.html'],
	},
	{
		id: 'behavior.listItem.default',
		profileKind: 'listItem',
		inputEvidence: { evidence: ['childOfList'] },
		allowedFields: ['checked', 'children'],
		htmlProjection: {
			elements: ['li'],
			summary: 'List entries inside ordered or unordered lists.',
		},
		astProjection: {
			roles: ['blockContainer', 'listItem'],
			summary: 'List entry node legal only inside a list, holding block children for nesting.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'A bare item outside list structure degrades to its collapsed text content.',
		},
		fixtureRefs: ['tests/fixtures/footnotes--aside-ol-start.html'],
	},
	{
		id: 'behavior.codeBlock.default',
		profileKind: 'codeBlock',
		inputEvidence: { evidence: ['element:pre'] },
		allowedFields: ['language', 'value'],
		htmlProjection: {
			elements: ['pre'],
			summary: 'Preformatted code blocks, including normalized highlighter markup.',
		},
		astProjection: {
			roles: ['blockLeaf'],
			summary: 'Code block leaf node with raw code text and an optional language tag.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without fenced code support emit the raw code value as preformatted text.',
		},
		fixtureRefs: ['tests/fixtures/code-blocks--chroma-linenums.html'],
	},
	{
		id: 'behavior.mathBlock.default',
		profileKind: 'mathBlock',
		inputEvidence: { evidence: ['displayMath', 'element:math'] },
		allowedFields: ['value'],
		htmlProjection: {
			elements: ['math'],
			summary: 'Display math elements normalized to their serialized formula.',
		},
		astProjection: {
			roles: ['blockLeaf'],
			summary: 'Display-math leaf node holding the serialized formula source.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without math support emit the serialized formula source as text.',
		},
		fixtureRefs: ['tests/fixtures/math--katex.html'],
	},
	{
		id: 'behavior.table.default',
		profileKind: 'table',
		inputEvidence: { evidence: ['element:table'] },
		allowedFields: ['caption', 'rows'],
		htmlProjection: {
			elements: ['table'],
			summary: 'Data tables with captions, row sections, header cells, spans and block content.',
		},
		astProjection: {
			roles: ['blockContainer', 'tabular'],
			summary: 'Table node with semantic row and cell records containing block content.',
		},
		fallback: {
			strategy: 'html-passthrough',
			summary: 'Exporters without table support emit the preserved HTML table projection.',
		},
		fixtureRefs: ['tests/fixtures/elements--data-table.html'],
	},
	{
		id: 'behavior.figure.default',
		profileKind: 'figure',
		inputEvidence: { evidence: ['element:figure'] },
		allowedFields: ['caption', 'children'],
		htmlProjection: {
			elements: ['figcaption', 'figure'],
			summary: 'Self-contained exhibits with an optional figcaption.',
		},
		astProjection: {
			roles: ['blockContainer'],
			summary: 'Figure node wrapping block content plus an optional inline caption.',
		},
		fallback: {
			strategy: 'html-passthrough',
			summary: 'Exporters without figure support emit the preserved HTML exhibit projection.',
		},
		fixtureRefs: ['tests/fixtures/elements--figure-content-wrapper.html'],
	},
	{
		id: 'behavior.media.default',
		profileKind: 'media',
		inputEvidence: { evidence: ['element:video'] },
		allowedFields: ['controls', 'mediaKind', 'poster', 'sources'],
		htmlProjection: {
			elements: ['video', 'source'],
			summary: 'Block-level video with a closed source candidate list, optional poster and controls evidence.',
		},
		astProjection: {
			roles: ['blockLeaf'],
			summary: 'Media block node carrying only the sanitized source/poster URLs and the boolean controls flag.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without native media support emit a link to the first admissible source URL.',
		},
		fixtureRefs: ['tests/fixtures/elements--embedded-videos.html'],
	},
	{
		id: 'behavior.callout.default',
		profileKind: 'callout',
		inputEvidence: { evidence: ['class:callout', 'element:aside'] },
		allowedFields: ['calloutKind', 'children', 'fold', 'title'],
		htmlProjection: {
			elements: ['aside', 'blockquote'],
			summary: 'Admonition boxes standardized from GitHub alerts and callout asides.',
		},
		astProjection: {
			roles: ['blockContainer'],
			summary: 'Callout node with a closed-set category and block children.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without callout syntax emit the collapsed text of the callout body.',
		},
		fixtureRefs: ['tests/fixtures/callouts--obsidian-publish-callouts.html'],
	},
	{
		id: 'behavior.thematicBreak.default',
		profileKind: 'thematicBreak',
		inputEvidence: { evidence: ['element:hr'] },
		allowedFields: ['location'],
		htmlProjection: {
			elements: ['hr'],
			summary: 'Horizontal rules acting as section separators.',
		},
		astProjection: {
			roles: ['blockLeaf'],
			summary: 'Thematic break leaf node carrying no fields beyond its optional location.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without thematic break support emit an empty separator line.',
		},
		fixtureRefs: ['tests/fixtures/issues--114-leading-hr.html'],
	},
	{
		id: 'behavior.emphasis.default',
		profileKind: 'emphasis',
		inputEvidence: { evidence: ['element:em'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['em', 'i'],
			summary: 'Emphasis elements carrying inline content.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Emphasis inline node whose children are the closed inline set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without emphasis support emit the collapsed child text unstressed.',
		},
		fixtureRefs: ['tests/fixtures/general--wikipedia.html'],
	},
	{
		id: 'behavior.strong.default',
		profileKind: 'strong',
		inputEvidence: { evidence: ['element:strong'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['b', 'strong'],
			summary: 'Strong importance elements carrying inline content.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Strong inline node whose children are the closed inline set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without strong support emit the collapsed child text unemphasized.',
		},
		fixtureRefs: ['tests/fixtures/general--wikipedia-ipa-pronunciation.html'],
	},
	{
		id: 'behavior.delete.default',
		profileKind: 'delete',
		inputEvidence: { evidence: ['element:del'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['del', 's'],
			summary: 'Strikethrough and deletion elements carrying inline content.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Delete inline node whose children are the closed inline set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without strikethrough support emit the collapsed child text unmarked.',
		},
		fixtureRefs: ['tests/fixtures/general--scp-wiki.wikidot.com-scp-9935.html'],
	},
	{
		id: 'behavior.subscript.default',
		profileKind: 'subscript',
		inputEvidence: { evidence: ['element:sub'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['sub'],
			summary: 'Typographic subscript elements carrying inline content.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Subscript inline node whose children are the closed inline set.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without subscript support emit the collapsed child text at baseline level.',
		},
		fixtureRefs: ['tests/fixtures/footnotes--maggieappleton.com-xanadu-patterns.html'],
	},
	{
		id: 'behavior.superscript.default',
		profileKind: 'superscript',
		inputEvidence: { evidence: ['element:sup'] },
		allowedFields: ['children'],
		htmlProjection: {
			elements: ['sup'],
			summary: 'Typographic superscript elements (excluding footnote citation markers) carrying inline content.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Superscript inline node whose children are the closed inline set; footnote markers use footnoteRef instead.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without superscript support emit the collapsed child text at baseline level.',
		},
		fixtureRefs: ['tests/fixtures/issues--144-arxiv-footnote-marks.html'],
	},
	{
		id: 'behavior.codeInline.default',
		profileKind: 'codeInline',
		inputEvidence: { evidence: ['element:code'] },
		allowedFields: ['value'],
		htmlProjection: {
			elements: ['code'],
			summary: 'Inline code spans outside preformatted blocks.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Code span leaf node with raw code text; nested inline nodes are unrepresentable.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without code span support emit the raw code value as plain text.',
		},
		fixtureRefs: ['tests/fixtures/issues--168-links-inside-inline-code.html'],
	},
	{
		id: 'behavior.mathInline.default',
		profileKind: 'mathInline',
		inputEvidence: { evidence: ['element:math', 'inlineMath'] },
		allowedFields: ['value'],
		htmlProjection: {
			elements: ['math'],
			summary: 'Inline math elements normalized to their serialized formula.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Inline-math leaf node holding the serialized formula source.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without inline math support emit the serialized formula source as text.',
		},
		fixtureRefs: ['tests/fixtures/math--katex-data-math.html'],
	},
	{
		id: 'behavior.link.default',
		profileKind: 'link',
		inputEvidence: { evidence: ['element:a'] },
		allowedFields: ['children', 'href', 'targetId', 'title'],
		htmlProjection: {
			elements: ['a'],
			summary: 'Hyperlinks with a resolved, sanitized href and optional title.',
		},
		astProjection: {
			roles: ['inlineContainer'],
			summary: 'Link inline node with safe semantic URL fields and inline children.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without link support emit the collapsed anchor text without the URL.',
		},
		fixtureRefs: ['tests/fixtures/elements--javascript-links.html'],
	},
	{
		id: 'behavior.image.default',
		profileKind: 'image',
		inputEvidence: { evidence: ['element:img'] },
		allowedFields: ['alt', 'src', 'title'],
		htmlProjection: {
			elements: ['img'],
			summary: 'Inline images with a resolved, sanitized src and optional alt and title.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Image leaf node with safe semantic fields; it never nests inline content.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without image support emit the alt text, or nothing when alt is absent.',
		},
		fixtureRefs: ['tests/fixtures/elements--lazy-image.html'],
	},
	{
		id: 'behavior.break.default',
		profileKind: 'break',
		inputEvidence: { evidence: ['element:br'] },
		allowedFields: ['location'],
		htmlProjection: {
			elements: ['br'],
			summary: 'Hard line breaks inside inline content.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Hard-break leaf node carrying no fields beyond its optional location.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without hard break support emit a plain newline instead.',
		},
		fixtureRefs: ['tests/fixtures/elements--br-between-blocks.html'],
	},
	{
		id: 'behavior.footnoteRef.default',
		profileKind: 'footnoteRef',
		inputEvidence: { evidence: ['element:sup', 'footnoteMarker'] },
		allowedFields: ['reference'],
		htmlProjection: {
			elements: ['sup'],
			summary: 'Footnote reference markers standardized from anchors and sup elements.',
		},
		astProjection: {
			roles: ['inlineLeaf'],
			summary: 'Footnote reference leaf node holding the normalized footnote label.',
		},
		fallback: {
			strategy: 'plain-text',
			summary: 'Exporters without footnote support emit the normalized label as plain text.',
		},
		fixtureRefs: ['tests/fixtures/footnotes--hr-sup-numbered.html'],
	},
];

/** Kinds covered by the Story B additions (for internal cross-checks). */
export const INITIAL_ADDITIONAL_BEHAVIOR_KINDS: readonly ProfileNodeKind[] =
	INITIAL_ADDITIONAL_BEHAVIOR_DESCRIPTORS.map((descriptor) => descriptor.profileKind);
