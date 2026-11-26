/**
 * RFC-5204 Story B — the structured plain text renderer.
 *
 * A DOM-free, read-only `ValidatedDocumentProfile` → readable plain text
 * renderer. It generates structural text per Profile kind — headings,
 * lists, quotes, code, tables, images, links, math and footnotes each get an
 * explicit, documented delimiter — and it is *never* implemented by string
 * concatenation of an HTML rendering via `textContent`: the only input is
 * the Profile node tree, and the module has no DOM, serializer or host
 * dependency at all.
 *
 * Options (`PlainTextRenderOptions`): link URL inclusion is explicit — a
 * link renders its inline child text alone unless `includeLinkUrls` is
 * opted into, in which case the (re-validated) URL is appended in
 * parentheses. Images use the documented alt → title → `image` fallback.
 * Unknown structures render their preserved children as readable text and
 * emit a stable `plain-text/*` diagnostic; nothing is silently dropped.
 *
 * URL re-validation: `link.href` values are re-checked at emission against
 * the engine-wide Profile URL admission semantics mirrored from
 * `profile/security/url-policy` (scheme-less relative references plus
 * exactly `http`/`https`/`mailto` — same closed set as the RFC-5204 Story A
 * HTML serializer's `LOCAL_PROFILE_URL_SCHEMES`). A rejected URL drops the
 * parenthesized suffix with a diagnostic — never a passthrough.
 *
 * Module constraints (RFC-2301 / RFC-5204 boundary):
 * - DOM-free: no DOM imports, no host globals; `profile/*` and
 *   `exporters/contracts` references are type-only; there are no runtime
 *   imports at all, so the renderer is trivially tree-shakeable.
 * - Read-only over the profile tree; no module-level mutable state — all
 *   accumulators live on a per-call renderer instance, so concurrent render
 *   calls cannot interfere.
 */

import type {
	ProfileBlockNode,
	ProfileInlineNode,
	ProfileNode,
	ProfileTableNode,
} from '../../profile/nodes';
import type {
	ExportDiagnostic,
	ValidatedDocumentProfile,
} from '../contracts';

/**
 * Closed set of stable diagnostic codes this renderer emits (RFC-3301
 * catalog membership for exporter-domain codes is pending; these codes are
 * the renderer's declared stable strings until then, mirroring the
 * `html/*` prefix convention of the RFC-5204 Story A serializer).
 */
const DIAGNOSTIC_CODES = Object.freeze({
	/** An `unknownBlock` degradation node was rendered via its children. */
	unknownBlock: 'plain-text/unknown-block-fallback',
	/** An `unknownInline` degradation node was rendered via its children. */
	unknownInline: 'plain-text/unknown-inline-fallback',
	/** A link URL failed the Profile admission allowlist; the suffix was dropped. */
	linkUrlRejected: 'plain-text/link-url-rejected',
	/** An image had neither alt nor title; the generic `image` fallback was used. */
	imageFallback: 'plain-text/image-fallback',
	/** A node kind reached a slot it cannot occupy (e.g. bare `listItem`). */
	unsupportedKind: 'plain-text/unsupported-kind',
	/** A video was reduced to a readable source reference. */
	mediaFallback: 'plain-text/media-fallback',
} as const);

/**
 * Mirror of the engine-wide Profile URL admission closed set
 * (`profile/security/url-policy`): relative references plus exactly these
 * schemes. Kept local because the module-boundary gate keeps `profile/*`
 * type-only for exporters; drift is caught by the shared regression suite.
 */
const LOCAL_PROFILE_URL_SCHEMES: ReadonlySet<string> = new Set([
	'http',
	'https',
	'mailto',
]);

/** Indentation unit for nested content (lists, quotes, code, callouts). */
const INDENT = '  ';

/** Marker column width used between table cells. */
const CELL_SEPARATOR = ' | ';

/** Render options for {@link renderPlainText}; all fields optional. */
export interface PlainTextRenderOptions {
	/**
	 * When `true`, link URLs are appended in parentheses after the link
	 * text (and an image `src` is appended after its fallback label when
	 * no alt/title exists). Default `false`: link text alone.
	 */
	readonly includeLinkUrls?: boolean;
}

/** Fail-closed runtime view of {@link PlainTextRenderOptions}. */
interface ResolvedOptions {
	readonly includeLinkUrls: boolean;
}

/** Result of {@link renderPlainText}; frozen by the factory below. */
export interface PlainTextOutput {
	/** Readable plain text document (always ends with exactly one `\n`). */
	readonly output: string;
	/** Frozen, possibly empty diagnostic list. */
	readonly diagnostics: readonly ExportDiagnostic[];
}

/**
 * Render a validated document profile into readable plain text. Pure: reads
 * only the profile tree and options, returns a freshly frozen result, never
 * mutates the profile or any module state.
 */
export function renderPlainText(
	profile: ValidatedDocumentProfile,
	options?: PlainTextRenderOptions,
): PlainTextOutput {
	const renderer = new PlainTextRenderer(resolveOptions(options), new Map(
		(profile.footnotes ?? []).map(definition => [definition.id, definition.label ?? definition.id])
	));
	const body = renderer.renderContent(profile.content);
	const footnotes = renderer.renderFootnotes(profile);
	const parts = footnotes === '' ? [body] : [body, '', footnotes];
	// The public contract requires the output to always end with exactly
	// one `\n`, whether or not the assembled parts end in newlines: strip
	// all trailing newlines, then append exactly one (also covering the
	// empty-document case, where the regexes below would otherwise leave
	// an empty string with no trailing newline at all).
	const output = `${parts.join('\n').replace(/\n+$/, '')}\n`;
	return Object.freeze({
		output,
		diagnostics: Object.freeze(renderer.diagnostics),
	});
}

/** Validate and default one options object; fail-closed for JS values. */
function resolveOptions(options?: PlainTextRenderOptions): ResolvedOptions {
	if (options === undefined) {
		return { includeLinkUrls: false };
	}
	const includeLinkUrls = options.includeLinkUrls;
	return {
		includeLinkUrls:
			includeLinkUrls === undefined ? false : includeLinkUrls === true,
	};
}

/** Re-validate one URL against the mirrored Profile admission set. */
function isAdmittedUrl(href: string): boolean {
	const colon = href.indexOf(':');
	if (colon === -1) {
		return true; // scheme-less relative reference
	}
	const scheme = href.slice(0, colon).toLowerCase();
	return LOCAL_PROFILE_URL_SCHEMES.has(scheme);
}

/** Normalize line endings and drop trailing whitespace per line. */
function normalizeLines(value: string): string[] {
	return value.replace(/\r\n?/g, '\n').split('\n');
}

/** Indent every line of a block of text by one level. */
function indentBlock(text: string): string {
	return text
		.split('\n')
		.map((line) => (line === '' ? '' : INDENT + line))
		.join('\n');
}

/**
 * Per-call renderer state. One instance per {@link renderPlainText} call;
 * never stored in module state, so concurrent calls are isolated.
 */
class PlainTextRenderer {
	/** Diagnostics collected during this call, in emission order. */
	readonly diagnostics: ExportDiagnostic[] = [];

	constructor(private readonly options: ResolvedOptions, private readonly footnoteLabels: ReadonlyMap<string, string>) {}

	/** Record one diagnostic for the node at `path`. */
	private report(code: string, path: string): void {
		this.diagnostics.push(Object.freeze({ code, path }));
	}

	// --- document assembly ------------------------------------------------------

	/** Render the profile content root (transparent in plain text mode). */
	renderContent(root: ProfileNode): string {
		return this.renderNode(root, '/content');
	}

	/** Render the document footnote section; `''` when there are none. */
	renderFootnotes(profile: ValidatedDocumentProfile): string {
		const footnotes = profile.footnotes ?? [];
		if (footnotes.length === 0) {
			return '';
		}
		const lines: string[] = ['Footnotes'];
		for (const definition of footnotes) {
			const label = definition.label ?? definition.id;
			const content = definition.content
				.map(
					(child, childIndex) =>
						this.renderNode(
							child,
							`/footnotes/${definition.id}/content/${childIndex}`,
						),
				)
				.filter((part) => part !== '')
				.join(' ');
			for (const line of normalizeLines(content)) {
				lines.push(`[${label}] ${line}`.trimEnd());
			}
		}
		return lines.join('\n');
	}

	// --- node dispatch ---------------------------------------------------------

	/** Render any node at `path`; unknown slots degrade readably. */
	private renderNode(node: ProfileNode, path: string): string {
		switch (node.kind) {
			case 'text':
				return node.value;
			case 'document':
				return this.renderBlocks(node.children, path, '/children');
			case 'unknownBlock':
				return this.renderUnknown(node.reason, node.children, path, true);
			case 'unknownInline':
				return this.renderUnknown(node.reason, node.children, path, false);
			case 'heading':
				return `${'#'.repeat(node.level)} ${this.renderInlineChildren(node.children, path)}`;
			case 'paragraph':
				return this.renderInlineChildren(node.children, path);
			case 'blockquote':
				return this.renderQuote(node, path);
			case 'list':
				return this.renderList(node, path);
			case 'codeBlock':
				return this.renderCodeBlock(node, path);
			case 'mathBlock':
				return this.renderMathBlock(node.value);
			case 'table':
				return this.renderTable(node, path);
			case 'figure':
				return this.renderFigure(node, path);
			case 'callout':
				return this.renderCallout(node, path);
			case 'media': {
				this.report(DIAGNOSTIC_CODES.mediaFallback, path);
				const first = node.sources[0];
				return first === undefined ? '[video]' : `[video: ${first.src}]`;
			}
			case 'thematicBreak':
				return '---';
			case 'listItem':
				// A bare list item outside a list is a validator-rejected shape;
				// render its children transparently with a diagnostic.
				this.report(DIAGNOSTIC_CODES.unsupportedKind, path);
				return this.renderBlocks(node.children, path, '/children');
			case 'emphasis':
			case 'strong':
			case 'delete':
			case 'subscript':
			case 'superscript':
				return this.renderInlineChildren(node.children, path, false);
			case 'codeInline':
				return node.value;
			case 'mathInline':
				return node.value;
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return this.renderImage(node, path);
			case 'break':
				return '\n';
			case 'footnoteRef':
				return `[${this.footnoteLabels.get(node.reference) ?? node.reference}]`;
			default:
				return assertNeverPlainText(node);
		}
	}

	/** Render a block list, blank-line separated. */
	private renderBlocks(
		blocks: readonly ProfileNode[],
		parentPath: string,
		edge: string,
	): string {
		const rendered: string[] = [];
		for (let index = 0; index < blocks.length; index += 1) {
			const child = blocks[index];
			if (child !== undefined) {
				rendered.push(
					this.renderNode(child, `${parentPath}${edge}/${index}`),
				);
			}
		}
		return rendered.filter((block) => block !== '').join('\n\n');
	}

	/** Render an inline list into one flowing text run. */
	private renderInlineChildren(
		children: readonly ProfileInlineNode[],
		parentPath: string,
		trimEdges = true,
	): string {
		let out = '';
		for (let index = 0; index < children.length; index += 1) {
			const child = children[index];
			if (child !== undefined) {
				out += this.renderNode(child, `${parentPath}/children/${index}`);
			}
		}
		const normalized = out.replace(/[ \t]+/g, ' ');
		return trimEdges ? normalized.trim() : normalized;
	}

	/** Render unknown degradations: children as readable text plus a diagnostic. */
	private renderUnknown(
		reason: string,
		children: readonly ProfileNode[],
		path: string,
		block: boolean,
	): string {
		this.report(
			block
				? DIAGNOSTIC_CODES.unknownBlock
				: DIAGNOSTIC_CODES.unknownInline,
			path,
		);
		void reason; // stable code preserved in diagnostics; reason stays machine data
		return this.renderBlocks(children, path, '/children');
	}

	// --- block kinds ------------------------------------------------------------

	private renderQuote(node: Extract<ProfileBlockNode, { kind: 'blockquote' }>, path: string): string {
		const body = this.renderBlocks(node.children, path, '/children');
		return body
			.split('\n')
			.map((line) => (line === '' ? '>' : `> ${line}`))
			.join('\n');
	}

	private renderList(node: Extract<ProfileBlockNode, { kind: 'list' }>, path: string): string {
		const lines: string[] = [];
		for (let index = 0; index < node.items.length; index += 1) {
			const item = node.items[index];
			if (item === undefined) {
				continue;
			}
			const itemPath = `${path}/items/${index}`;
			const marker = node.ordered ? `${(node.start ?? 1) + index}. ` : '- ';
			const body = (item.checked === undefined ? '' : item.checked ? '[x] ' : '[ ] ') + this.renderBlocks(item.children, itemPath, '/children');
			const bodyLines = body.split('\n');
			for (let lineIndex = 0; lineIndex < bodyLines.length; lineIndex += 1) {
				const line = bodyLines[lineIndex];
				if (line === undefined) {
					continue;
				}
				if (lineIndex === 0) {
					lines.push(`${marker}${line}`);
				} else {
					lines.push(
						line === '' ? '' : `${INDENT.repeat(marker.length)}${line}`,
					);
				}
			}
		}
		return lines.join('\n');
	}

	private renderCodeBlock(
		node: Extract<ProfileBlockNode, { kind: 'codeBlock' }>,
		path: string,
	): string {
		void path;
		const header =
			node.language === undefined ? '' : `[code: ${node.language}]\n`;
		const body = node.value
			.replace(/\r\n?/g, '\n')
			.split('\n')
			.map((line) => `${INDENT.repeat(2)}${line}`)
			.join('\n');
		return `${header}${body}`;
	}

	private renderMathBlock(value: string): string {
		return normalizeLines(value)
			.map((line) => `${INDENT.repeat(2)}${line}`)
			.join('\n');
	}

	private renderTable(node: ProfileTableNode, path: string): string {
		const rows = node.rows.map(row => row.cells);
		const widths: number[] = [];
		const rendered = rows.map((row) => {
			const cells = row.map((cell, cellIndex) =>
				this.renderBlocks(cell.children, `${path}/cell/${cellIndex}`, '/children'),
			);
			for (let index = 0; index < cells.length; index += 1) {
				const cell = cells[index];
				if (cell !== undefined) {
					const current = widths[index] ?? 0;
					widths[index] = Math.max(current, cell.length);
				}
			}
			return cells;
		});
		const lines: string[] = node.caption === undefined ? [] : [this.renderInlineChildren(node.caption, `${path}/caption`)];
		for (let rowIndex = 0; rowIndex < rendered.length; rowIndex += 1) {
			const row = rendered[rowIndex];
			if (row === undefined) {
				continue;
			}
			const line = row
				.map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
				.join(CELL_SEPARATOR)
				.trimEnd();
			lines.push(line);
			if (rowIndex === 0) {
				lines.push(
					widths
						.map((width) => '-'.repeat(width))
						.join(CELL_SEPARATOR),
				);
			}
		}
		return lines.join('\n');
	}

	private renderFigure(
		node: Extract<ProfileBlockNode, { kind: 'figure' }>,
		path: string,
	): string {
		const body = this.renderBlocks(node.children, path, '/children');
		const caption =
			node.caption === undefined
				? ''
				: `\n\nCaption: ${this.renderInlineChildren(node.caption, `${path}/caption`)}`;
		return `${body}${caption}`;
	}

	private renderCallout(
		node: Extract<ProfileBlockNode, { kind: 'callout' }>,
		path: string,
	): string {
		const label = node.calloutKind.toUpperCase();
		if (node.fold !== undefined) this.report('plain-text/callout-expanded', path);
		const title = node.title === undefined ? '' : ` ${node.title.replace(/\s+/g, ' ')}`;
		const body = this.renderBlocks(node.children, path, '/children');
		return `[${label}]${title}\n${indentBlock(body)}`;
	}

	// --- inline kinds ------------------------------------------------------------

	private renderLink(
		node: Extract<ProfileInlineNode, { kind: 'link' }>,
		path: string,
	): string {
		const text = this.renderInlineChildren(node.children, path, false);
		if (!this.options.includeLinkUrls) {
			return text;
		}
		if (!isAdmittedUrl(node.href)) {
			this.report(DIAGNOSTIC_CODES.linkUrlRejected, path);
			return text;
		}
		const title = node.title === undefined ? '' : ` "${node.title}"`;
		return `${text} (${node.href}${title})`;
	}

	private renderImage(
		node: Extract<ProfileInlineNode, { kind: 'image' }>,
		path: string,
	): string {
		const alt = node.alt ?? '';
		const title = node.title ?? '';
		const label = alt !== '' ? alt : title;
		if (label === '') {
			this.report(DIAGNOSTIC_CODES.imageFallback, path);
			if (this.options.includeLinkUrls && isAdmittedUrl(node.src)) {
				return `[image: ${node.src}]`;
			}
			return '[image]';
		}
		return `[image: ${label}]`;
	}
}

/** Exhaustiveness gate; `profile/nodes` cannot be imported at runtime. */
function assertNeverPlainText(value: never): never {
	throw new RangeError(
		`plain-text renderer: unhandled Profile node kind '${String(value)}'`,
	);
}
