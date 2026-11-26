import { collectLinkTargets } from '../anchors';
/**
 * RFC-5204 Story A — the safe HTML fragment serializer.
 *
 * A DOM-free, read-only `ValidatedDocumentProfile` → restricted HTML
 * fragment renderer. It never re-enters the DOM and never replays source
 * markup: output is assembled by string emission through a single
 * tag choke point that re-checks {@link isWhitelistedElement} and a single
 * attribute choke point that re-checks {@link whitelistedAttributesFor}, so
 * a table drift in `./whitelist` fails closed instead of leaking an
 * unreviewed tag or attribute. Raw `class`, `style`, `srcdoc`, `on*`
 * handlers and arbitrary `data-*` have no whitelist entry and therefore
 * cannot reach the output. Anchor ids are generated from validated footnote ids only. Every text and attribute value crosses
 * `./escaping` exactly once at the point of emission.
 *
 * URL re-validation: `link.href` / `image.src` are re-checked at emission
 * time against the engine-wide Profile URL admission semantics
 * (`profile/security/url-policy`): scheme-less relative references plus
 * exactly `http`/`https`/`mailto`. The module-boundary gate keeps exporters
 * runtime-import-free of `profile/*`, so the policy is mirrored here as the
 * frozen {@link LOCAL_PROFILE_URL_SCHEMES} tuple (same closed set as
 * `PROFILE_LINK_URL_SCHEMES` / `VALIDATOR_ALLOWED_URL_SCHEMES`); a rejected
 * URL drops the attribute with a diagnostic — never a passthrough.
 *
 * Fallbacks (each reported as a stable `html/*` diagnostic with the JSON
 * pointer path of the offending node): `unknownBlock`/`unknownInline`
 * render their preserved children inside the whitelist's neutral `div`/`span`
 * degradation container; a `listItem` reaching a block slot outside a list
 * (a validator-rejected shape) renders its children transparently; an
 * out-of-shape code language drops only the `data-language` attribute; a
 * non-canonical callout kind drops only `data-callout`.
 *
 * Module constraints (RFC-2301 / RFC-5204 boundary):
 * - DOM-free: no DOM imports, no host globals; `profile/*` references are
 *   type-only; the only runtime imports are sibling modules inside
 *   `exporters/`.
 * - Read-only over the profile tree; no module-level mutable state — all
 *   accumulators live on a per-call serializer instance, so concurrent
 *   serialize calls cannot interfere.
 */

import type {
	ProfileBlockNode,
	ProfileCalloutNode,
	ProfileImageNode,
	ProfileInlineNode,
	ProfileLinkNode,
	ProfileMediaNode,
	ProfileNode,
	ProfileTableNode
} from '../../profile/nodes';
import type {
	ValidatedDocumentProfile,
	ExportDiagnostic,
	ExportCapabilityEntry,
	ExporterCapabilityLevel,
	ExportDegradation
} from '../contracts';
import type { ProfileNodeKind } from '../../profile/nodes';
import {
	CODE_LANGUAGE_PATTERN,
	HEADING_ELEMENTS,
	LIST_ELEMENTS,
	MATH_DISPLAY_VALUES,
	isCalloutKind,
	isWhitelistedElement,
	urlAttributeFor,
	whitelistedAttributesFor
} from './whitelist';
import { escapeHtmlAttribute, escapeHtmlText } from './escaping';

/**
 * Closed set of stable diagnostic codes this serializer emits (RFC-3301
 * catalog membership for exporter-domain codes is pending; these codes are
 * the serializer's declared stable strings until then).
 */
const DIAGNOSTIC_CODES = Object.freeze({
	/** A URL failed the Profile admission allowlist; its attribute was dropped. */
	urlRejected: 'html/url-rejected',
	/** A `codeBlock` language failed the attribute shape; `data-language` was dropped. */
	languageDropped: 'html/code-language-dropped',
	/** A callout kind is not canonical; `data-callout` was dropped. */
	calloutKindDropped: 'html/callout-kind-dropped',
	/** An `unknownBlock` degradation node was rendered via its children. */
	unknownBlock: 'html/unknown-block-fallback',
	/** An `unknownInline` degradation node was rendered via its children. */
	unknownInline: 'html/unknown-inline-fallback',
	/** A node kind reached a slot it cannot occupy (e.g. bare `listItem`). */
	unsupportedKind: 'html/unsupported-kind'
} as const);

/**
 * Local runtime mirror of the Profile URL admission scheme whitelist
 * (`profile/security/url-policy` `PROFILE_LINK_URL_SCHEMES`, colon-less).
 * Kept in sync by review with that closed set; the boundary gate forbids
 * the runtime import, and this serializer must not widen it unilaterally.
 */
const LOCAL_PROFILE_URL_SCHEMES: readonly string[] = Object.freeze([
	'http',
	'https',
	'mailto'
]);

const LOCAL_PROFILE_URL_SCHEME_INDEX: ReadonlySet<string> = new Set(
	LOCAL_PROFILE_URL_SCHEMES
);

/** Scheme-token shape after evasion stripping (mirror of the url-policy). */
const LOCAL_URL_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.\-]*:/;

/** Evasion characters (whitespace + C0 controls) stripped before matching. */
const LOCAL_URL_EVASION_CHARACTERS = /[\s\u0000-\u001F]+/g;

/**
 * Re-validate one URL against the Profile admission semantics: strip
 * whitespace/control evasion, then accept scheme-less relative references
 * and exactly {@link LOCAL_PROFILE_URL_SCHEMES}. Everything else —
 * `javascript:`, `data:` (including `data:image/`), `tel:`, unknown schemes
 * — is rejected and its attribute is dropped with a diagnostic.
 */
function isAdmissibleUrl(url: string): boolean {
	const normalized = url
		.replace(LOCAL_URL_EVASION_CHARACTERS, '')
		.toLowerCase();
	const match = LOCAL_URL_SCHEME_PATTERN.exec(normalized);
	if (match === null) return true;
	const scheme = match[0]?.slice(0, -1) ?? '';
	return LOCAL_PROFILE_URL_SCHEME_INDEX.has(scheme);
}

/** Elements serialized as void tags (no closing tag, no children). */
const VOID_ELEMENTS: ReadonlySet<string> = new Set(['br', 'hr', 'img', 'source']);

/** Exhaustiveness gate; `profile/nodes` cannot be imported at runtime. */
function assertNeverHtml(value: never): never {
	throw new RangeError(
		`html serializer: unhandled Profile node kind '${String(value)}'`
	);
}

/** Result of {@link serializeHtmlFragment}; frozen by the factory below. */
export interface HtmlFragmentOutput {
	/** Restricted HTML fragment (no `<html>`/`<body>` wrapper). */
	readonly output: string;
	/** Frozen, possibly empty diagnostic list. */
	readonly diagnostics: readonly ExportDiagnostic[];
	/** Frozen per-kind capability summary (RFC-5101 outcome fields). */
	readonly capabilities: readonly ExportCapabilityEntry[];
	/** Frozen per-(kind, strategy) fallbacks applied during rendering. */
	readonly degradations: readonly ExportDegradation[];
}

/**
 * Declared fallback strategy per degraded kind, mirroring the RFC-3201
 * behavior contract (`profile/behaviors/initialDescriptors`): unknown
 * markup passes its HTML projection through; everything else degrades to
 * plain text. Type-only mirror — the registry cannot be runtime-imported
 * across the exporter boundary.
 */
const DEGRADED_KIND_STRATEGY: Readonly<
	Record<string, 'plain-text' | 'html-passthrough'>
> = Object.freeze({
	unknownBlock: 'html-passthrough',
	unknownInline: 'html-passthrough'
});

/** The declared strategy for a degraded kind (fail-closed default). */
function strategyForKind(kind: ProfileNodeKind): 'plain-text' | 'html-passthrough' {
	return DEGRADED_KIND_STRATEGY[kind] ?? 'plain-text';
}

/**
 * Serialize a validated document profile into a restricted HTML fragment.
 * Pure: reads only the profile tree, returns a freshly frozen result, never
 * mutates the profile or any module state.
 */
export function serializeHtmlFragment(
	profile: ValidatedDocumentProfile,
	content?: ProfileNode,
	path = '/content',
): HtmlFragmentOutput {
	const serializer = new ProfileHtmlSerializer();
	const output = serializer.renderProfile(profile, content, path);
	return Object.freeze({
		output,
		diagnostics: Object.freeze(serializer.diagnostics),
		capabilities: Object.freeze(serializer.capabilities()),
		degradations: Object.freeze(serializer.degradations())
	});
}

/**
 * Per-call renderer state. One instance per {@link serializeHtmlFragment}
 * call; never stored in module state, so concurrent calls are isolated.
 */
class ProfileHtmlSerializer {
	private fragmentOnly = false;
	private readonly linkTargets = new Set<string>();
	private readonly footnoteLabels = new Map<string, string>();

	renderProfile(profile: ValidatedDocumentProfile, content?: ProfileNode, path = '/content'): string {
		this.fragmentOnly = content !== undefined;
		for (const id of collectLinkTargets(profile)) this.linkTargets.add(id);
		if (content !== undefined) this.linkTargets.delete(content.id);
		for (const definition of profile.footnotes ?? []) {
			this.footnoteLabels.set(definition.id, definition.label ?? definition.id);
		}
		const body = content === undefined ? this.renderContent(profile.content) : this.renderNode(content, path);
		if (content !== undefined) return body;
		const definitions = (profile.footnotes ?? []).map((definition, index) => {
			const anchor = this.renderElement('a', [this.attribute('a', 'id', `h2w-fn-${definition.id}`)], '');
			const label = this.renderElement('p', [], `${anchor}[${escapeHtmlText(definition.label ?? definition.id)}]`);
			return this.renderElement('div', [], label + this.renderChildrenTransparent(definition.content, `/footnotes/${index}/content`));
		}).join('');
		return body + definitions;
	}
	/** Diagnostics collected during this call, in emission order. */
	readonly diagnostics: ExportDiagnostic[] = [];

	/** Per-kind visit counts (capability summary source). */
	private readonly kindCounts = new Map<ProfileNodeKind, number>();

	/** Per-kind degradation counts (queryable fallback source). */
	private readonly degradedCounts = new Map<ProfileNodeKind, number>();

	/** Frozen capability entries for the visited kinds, sorted by kind. */
	capabilities(): ExportCapabilityEntry[] {
		const entries: ExportCapabilityEntry[] = [];
		for (const [kind, count] of this.kindCounts) {
			const level: ExporterCapabilityLevel = this.degradedCounts.has(kind)
				? 'approximate'
				: 'exact';
			entries.push({ kind, level, count });
		}
		return entries.sort((a, b) =>
			a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0,
		);
	}

	/** Frozen degradation entries for the degraded kinds, sorted by kind. */
	degradations(): ExportDegradation[] {
		const entries: ExportDegradation[] = [];
		for (const [kind, count] of this.degradedCounts) {
			entries.push({ kind, strategy: strategyForKind(kind), count });
		}
		return entries.sort((a, b) =>
			a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0,
		);
	}

	/** Count one visited node kind. */
	private count(kind: ProfileNodeKind): void {
		this.kindCounts.set(kind, (this.kindCounts.get(kind) ?? 0) + 1);
	}

	/** Record one applied declared fallback for a node kind. */
	private degrade(kind: ProfileNodeKind): void {
		this.degradedCounts.set(kind, (this.degradedCounts.get(kind) ?? 0) + 1);
	}

	/** Record one diagnostic for the node at `path`. */
	private report(code: string, path: string): void {
		this.diagnostics.push(Object.freeze({ code, path }));
	}

	/** Render the profile content root (fragment mode: transparent). */
	renderContent(root: ProfileNode): string {
		return this.renderNode(root, '/content');
	}

	// --- tag emission choke points -------------------------------------------

	/**
	 * Emit one open tag. Fail-closed: the element must be a member of the
	 * whitelist even though the kind→element tables already guarantee it —
	 * table drift throws instead of emitting an unreviewed tag.
	 */
	private openTag(element: string, attributes: readonly string[]): string {
		this.assertWhitelisted(element);
		if (attributes.length === 0) return `<${element}>`;
		return `<${element} ${attributes.join(' ')}>`;
	}

	/** Emit one close tag (or nothing for void elements). */
	private closeTag(element: string): string {
		if (VOID_ELEMENTS.has(element)) return '';
		return `</${element}>`;
	}

	/**
	 * Emit one `name="value"` attribute pair. Fail-closed: `name` must be in
	 * the element's closed attribute set, and the value is escaped exactly
	 * once, here, for a double-quoted position.
	 */
	private attribute(
		element: string,
		name: string,
		value: string
	): string {
		const allowed = whitelistedAttributesFor(element);
		if (name === 'id' && !/^h2w-(?:fn-fn|node-n)[1-9][0-9]*$/.test(value)) {
			throw new RangeError('html serializer: only generated document anchors are admitted');
		}
		if (!allowed.includes(name)) {
			throw new RangeError(
				`html serializer: attribute '${name}' is not whitelisted on element '${element}'`
			);
		}
		return `${name}="${escapeHtmlAttribute(value)}"`;
	}

	private assertWhitelisted(element: string): void {
		if (!isWhitelistedElement(element)) {
			throw new RangeError(
				`html serializer: element '${element}' is not in the HTML element whitelist`
			);
		}
	}

	// --- node dispatch ---------------------------------------------------------

	/** Render any node at `path` (JSON pointer of the node inside the profile). */
	private renderNode(node: ProfileNode, path: string): string {
		if (this.linkTargets.delete(node.id)) {
			if (node.kind === 'listItem') {
				this.count(node.kind);
				return this.renderElement('li', [this.attribute('li', 'id', `h2w-node-${node.id}`)], (node.checked === undefined ? '' : node.checked ? '[x] ' : '[ ] ') + this.renderChildrenTransparent(node.children, `${path}/children`));
			}
			return this.renderElement('span', [this.attribute('span', 'id', `h2w-node-${node.id}`)], '') + this.renderNode(node, path);
		}
		this.count(node.kind);
		switch (node.kind) {
			case 'text':
				return escapeHtmlText(node.value);
			case 'document':
				return this.renderChildrenTransparent(
					node.children,
					`${path}/children`
				);
			case 'unknownBlock':
				this.report(DIAGNOSTIC_CODES.unknownBlock, path);
				this.degrade('unknownBlock');
				return this.wrapChildren(
					'div',
					node.children,
					`${path}/children`
				);
			case 'unknownInline':
				this.report(DIAGNOSTIC_CODES.unknownInline, path);
				this.degrade('unknownInline');
				return this.wrapChildren(
					'span',
					node.children,
					`${path}/children`
				);
			case 'heading':
				return this.renderHeading(node.level, node.children, path);
			case 'paragraph':
				return this.wrapChildren('p', node.children, `${path}/children`);
			case 'blockquote':
				return this.wrapChildren(
					'blockquote',
					node.children,
					`${path}/children`
				);
			case 'list':
				return this.renderList(node.ordered, node.items, path, node.start);
			case 'listItem':
				return this.renderElement('li', [], (node.checked === undefined ? '' : node.checked ? '[x] ' : '[ ] ') + this.renderChildrenTransparent(node.children, `${path}/children`));
			case 'codeBlock':
				return this.renderCodeBlock(node.value, node.language, path);
			case 'mathBlock':
				return this.renderMath(node.value, 'block');
			case 'mathInline':
				return this.renderMath(node.value, 'inline');
			case 'table':
				return this.renderTable(node, path);
			case 'figure':
				return this.renderFigure(node.children, node.caption, path);
			case 'callout':
				return this.renderCallout(node, path);
			case 'thematicBreak':
				return this.openTag('hr', []);
			case 'emphasis':
				return this.wrapChildren('em', node.children, `${path}/children`);
			case 'strong':
				return this.wrapChildren(
					'strong',
					node.children,
					`${path}/children`
				);
			case 'delete':
				return this.wrapChildren('del', node.children, `${path}/children`);
			case 'subscript':
				return this.wrapChildren('sub', node.children, `${path}/children`);
			case 'superscript':
				return this.wrapChildren('sup', node.children, `${path}/children`);
			case 'codeInline':
				return this.renderElement(
					'code',
					[],
					escapeHtmlText(node.value)
				);
			case 'link':
				return this.renderLink(node, path);
			case 'image':
				return this.renderImage(node, path);
			case 'media':
				return this.renderMedia(node, path);
			case 'break':
				return this.openTag('br', []);
			case 'footnoteRef':
				if (this.fragmentOnly) {
					this.report('html/footnote-reference-expanded', path);
					this.degrade('footnoteRef');
					return this.renderElement('sup', [], escapeHtmlText(this.footnoteLabels.get(node.reference) ?? node.reference));
				}
				return this.renderElement(
					'sup',
					[],
					this.renderElement('a', [this.attribute('a', 'href', `#h2w-fn-${node.reference}`)],
						escapeHtmlText(this.footnoteLabels.get(node.reference) ?? node.reference))
				);
			default:
				return assertNeverHtml(node);
		}
	}

	/** Render children of a transparent node with no element of its own. */
	private renderChildrenTransparent(
		children: readonly ProfileNode[],
		path: string
	): string {
		return children
			.map((child, index) =>
				this.renderNode(child, `${path}/${index}`)
			)
			.join('');
	}

	/** Wrap rendered children in one whitelisted element. */
	private wrapChildren(
		element: string,
		children: readonly ProfileNode[],
		path: string
	): string {
		return this.renderElement(
			element,
			[],
			this.renderChildrenTransparent(children, path)
		);
	}

	/** Assemble one element from already-whitelisted attribute strings. */
	private renderElement(
		element: string,
		attributes: readonly string[],
		inner: string
	): string {
		return `${this.openTag(element, attributes)}${inner}${this.closeTag(element)}`;
	}

	// --- block kinds -----------------------------------------------------------

	private renderHeading(
		level: number,
		children: readonly ProfileInlineNode[],
		path: string
	): string {
		const element = HEADING_ELEMENTS[level - 1];
		if (element === undefined) {
			throw new RangeError(
				`html serializer: heading level ${level} is outside the heading family`
			);
		}
		return this.wrapChildren(element, children, `${path}/children`);
	}

	private renderList(
		ordered: boolean,
		items: readonly ProfileNode[],
		path: string,
		start?: number
	): string {
		const element = ordered
			? LIST_ELEMENTS.ordered
			: LIST_ELEMENTS.unordered;
		const rendered = items
			.map((item, index) => this.renderNode(item, `${path}/items/${index}`))
			.join('');
		return this.renderElement(element, ordered && start !== undefined ? [this.attribute('ol', 'start', String(start))] : [], rendered);
	}

	private renderCodeBlock(
		value: string,
		language: string | undefined,
		path: string
	): string {
		const attributes: string[] = [];
		if (language !== undefined) {
			if (CODE_LANGUAGE_PATTERN.test(language)) {
				attributes.push(this.attribute('code', 'data-language', language));
			} else {
				this.report(DIAGNOSTIC_CODES.languageDropped, path);
				this.degrade('codeBlock');
			}
		}
		return `${this.openTag('pre', [])}${this.renderElement('code', attributes, escapeHtmlText(value))}</pre>`;
	}

	private renderMath(value: string, display: string): string {
		const displayValue = MATH_DISPLAY_VALUES.includes(display)
			? display
			: 'inline';
		return this.renderElement(
			'math',
			[this.attribute('math', 'display', displayValue)],
			escapeHtmlText(value)
		);
	}

	private renderTable(node: ProfileTableNode, path: string): string {
		let inner = node.caption === undefined ? '' : this.renderElement('caption', [], this.renderChildrenTransparent(node.caption, `${path}/caption`));
		let sectionTag = '';
		let sectionRows = '';
		const flush = (): void => {
			if (sectionTag !== '') inner += this.renderElement(sectionTag, [], sectionRows);
			sectionRows = '';
		};
		for (const [index, row] of node.rows.entries()) {
			const tag = row.section === 'head' ? 'thead' : row.section === 'foot' ? 'tfoot' : 'tbody';
			if (tag !== sectionTag) { flush(); sectionTag = tag; }
			const cells = row.cells.map((cell, cellIndex) => {
				const tag = cell.header ? 'th' : 'td';
				const attributes = [];
				if (cell.rowSpan !== undefined) attributes.push(this.attribute(tag, 'rowspan', String(cell.rowSpan)));
				if (cell.colSpan !== undefined) attributes.push(this.attribute(tag, 'colspan', String(cell.colSpan)));
				return this.renderElement(tag, attributes, this.renderChildrenTransparent(cell.children, `${path}/rows/${index}/cells/${cellIndex}/children`));
			}).join('');
			sectionRows += this.renderElement('tr', [], cells);
		}
		flush();
		return this.renderElement('table', [], inner);
	}

	private renderFigure(
		children: readonly ProfileBlockNode[],
		caption: readonly ProfileInlineNode[] | undefined,
		path: string
	): string {
		const body = children
			.map((child, index) =>
				this.renderNode(child, `${path}/children/${index}`)
			)
			.join('');
		const captionHtml =
			caption === undefined
				? ''
				: this.wrapChildren(
						'figcaption',
						caption,
						`${path}/caption`
					);
		return this.renderElement('figure', [], `${body}${captionHtml}`);
	}

	private renderCallout(node: ProfileCalloutNode, path: string): string {
		const { calloutKind, children } = node;
		const attributes: string[] = [];
		if (isCalloutKind(calloutKind)) {
			attributes.push(this.attribute('aside', 'data-callout', calloutKind));
		} else {
			this.report(DIAGNOSTIC_CODES.calloutKindDropped, path);
			this.degrade('callout');
		}
		const inner = children
			.map((child, index) =>
				this.renderNode(child, `${path}/children/${index}`)
			)
			.join('');
		if (node.fold !== undefined) {
			const summary = this.renderElement('summary', [], escapeHtmlText(node.title ?? calloutKind));
			const open = node.fold === '+' ? [this.attribute('details', 'open', '')] : [];
			return this.renderElement('aside', attributes, this.renderElement('details', open, summary + inner));
		}
		const title = node.title === undefined ? '' : this.renderElement('p', [], this.renderElement('strong', [], escapeHtmlText(node.title)));
		return this.renderElement('aside', attributes, title + inner);
	}

	// --- inline URL carriers ---------------------------------------------------

	private renderLink(node: ProfileLinkNode, path: string): string {
		const urlAttribute = urlAttributeFor('a');
		if (urlAttribute === null) {
			throw new RangeError(
				'html serializer: whitelist lost the a/href URL mapping'
			);
		}
		const attributes: string[] = [];
		if (isAdmissibleUrl(node.href)) {
			attributes.push(this.attribute('a', 'href', node.href));
		} else {
			this.report(DIAGNOSTIC_CODES.urlRejected, `${path}/href`);
			this.degrade('link');
		}
		if (node.title !== undefined) {
			attributes.push(this.attribute('a', 'title', node.title));
		}
		const inner = node.children
			.map((child, index) =>
				this.renderNode(child, `${path}/children/${index}`)
			)
			.join('');
		return this.renderElement('a', attributes, inner);
	}

	private renderImage(node: ProfileImageNode, path: string): string {
		const urlAttribute = urlAttributeFor('img');
		if (urlAttribute === null) {
			throw new RangeError(
				'html serializer: whitelist lost the img/src URL mapping'
			);
		}
		if (!isAdmissibleUrl(node.src)) {
			this.report(DIAGNOSTIC_CODES.urlRejected, `${path}/src`);
			this.degrade('image');
			return '';
		}
		const attributes: string[] = [this.attribute('img', 'src', node.src)];
		if (node.alt !== undefined) {
			attributes.push(this.attribute('img', 'alt', node.alt));
		}
		if (node.title !== undefined) {
			attributes.push(this.attribute('img', 'title', node.title));
		}
		return this.openTag('img', attributes);
	}

	/**
	 * A media node as `<video …><source …/></video>`: the closed evidence set
	 * only. Every URL (each source `src`, the optional `poster`) is
	 * re-validated against the Profile admission policy at emission time; a
	 * rejected URL drops only its attribute with the stable `html/url-rejected`
	 * diagnostic, and a video left with no admissible source is dropped
	 * entirely (fail closed, never an empty player).
	 */
	private renderMedia(node: ProfileMediaNode, path: string): string {
		const attributes: string[] = [];
		if (node.controls) {
			attributes.push(this.attribute('video', 'controls', ''));
		}
		if (node.poster !== undefined) {
			if (isAdmissibleUrl(node.poster)) {
				attributes.push(this.attribute('video', 'poster', node.poster));
			} else {
				this.report(DIAGNOSTIC_CODES.urlRejected, `${path}/poster`);
				this.degrade('media');
			}
		}
		const sources: string[] = [];
		for (const [index, source] of node.sources.entries()) {
			if (isAdmissibleUrl(source.src)) {
				const sourceAttributes: string[] = [this.attribute('source', 'src', source.src)];
				if (source.type !== undefined) {
					sourceAttributes.push(this.attribute('source', 'type', source.type));
				}
				sources.push(this.openTag('source', sourceAttributes));
			} else {
				this.report(DIAGNOSTIC_CODES.urlRejected, `${path}/sources/${index}/src`);
				this.degrade('media');
			}
		}
		if (sources.length === 0) {
			return '';
		}
		return this.renderElement('video', attributes, sources.join(''));
	}
}
