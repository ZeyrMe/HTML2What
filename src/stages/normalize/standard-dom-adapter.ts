/**
 * RFC-5102 Story C production wiring — restricted standard-DOM adapter for
 * the Profile canonicalizer.
 *
 * Adapts one already-normalized DOM tree (any implementation that satisfies
 * the standard `Node`/`Element` structural surface: linkedom, JSDOM,
 * happy-dom or the browser) into the frozen {@link CanonicalDomNode} port
 * shape, mapping DOM-facing evidence markers onto the closed semantic role
 * set defined by `dom-adapter.ts`:
 *
 * - code: `<pre>` with a `<code>` child → `code-block` (value from the code
 *   element's text content; language from `data-lang` / `data-language` /
 *   `language-*` class evidence, mirroring the standard evidence
 *   order.
 * - math: `<math>` elements and `math.recover` payload markers
 *   (`data-defuddle-math="recovered"`) → `math-block` / `math-inline`, with
 *   the LaTeX value read from the TeX annotation, `data-latex` or `alttext`
 *   evidence (in the canonical trust order).
 * - footnotes: `<sup id="fnref:*">` citation markers → `footnote-ref`, with
 *   the reference id resolved against the caller-supplied map from host
 *   marker key to engine-minted definition id.
 * - callouts: `.callout[data-callout]` → `callout` with the closed-set kind
 *   (values outside the Profile set are not adapted; the element falls back
 *   to structural passthrough).
 * - embeds: YouTube/Twitter/X `<iframe>` embeds → `image` with the canonical
 *   watch/status URL (the canonical embed rule).
 *
 * The adapter never copies `class`/`id`/`data-*` values into the Profile:
 * they are read here, on the DOM side, only to choose a closed semantic
 * role with its restricted payload. Elements with no mapping carry no
 * semantics and are handled by the structural canonicalizer or the
 * companion unknown-node handler (`standardDomUnknownHandler`).
 *
 * Module constraints:
 * - DOM-facing but implementation-free: only standard structural DOM types
 *   (`Node`, `Element`, `Document`, `DocumentFragment`) and no host globals,
 *   no concrete linkedom/JSDOM imports, no `instanceof` DOM constructors.
 * - No URL resolution and no network access: `href`/`src` values cross the
 *   port exactly as the normalized tree carries them (the upstream pipeline
 *   already sanitized and resolved them).
 * - Pure adaptation: the host tree is read, never mutated.
 */

import {
	createBreakNode,
	createDeleteNode,
	createEmphasisNode,
	createParagraphNode,
	createStrongNode,
	createThematicBreakNode,
	createUnknownBlockNode,
	type ProfileCalloutFold,
	type ProfileCalloutKind,
	type ProfileMediaSource
} from '../../profile/nodes';
import {
	freezeCanonicalDomNode,
	type CanonicalDomNode,
	type CanonicalDomNodeKind,
	type CanonicalElementSemantics,
	type DomCanonicalizerAdapter
} from './dom-adapter';
import type { UnknownNodeContext, UnknownNodeHandler } from './profile-canonicalizer';

/**
 * The closed Profile callout kind set (local runtime mirror of
 * `ProfileCalloutKind`, kept in sync by review). RFC-5102 Story C widened
 * it to the documented callout vocabulary incl. Obsidian aliases; values
 * outside the set are not adapted (structural passthrough), so no raw DOM
 * value leaks into a Profile.
 */
const CALLOUT_KINDS: ReadonlySet<string> = new Set([
	'note',
	'abstract',
	'summary',
	'tldr',
	'info',
	'todo',
	'tip',
	'hint',
	'important',
	'success',
	'check',
	'done',
	'question',
	'help',
	'faq',
	'warning',
	'caution',
	'attention',
	'failure',
	'fail',
	'missing',
	'danger',
	'error',
	'bug',
	'example',
	'quote',
	'cite'
]);

/** Narrow a `data-callout` value onto the closed Profile kind set. */
function asCalloutKind(value: string): ProfileCalloutKind | undefined {
	return CALLOUT_KINDS.has(value) ? (value as ProfileCalloutKind) : undefined;
}

/** Narrow a `data-callout-fold` value onto the closed fold marker set. */
function asCalloutFold(value: string | null): ProfileCalloutFold | undefined {
	return value === '-' || value === '+' ? value : undefined;
}

/** Width descriptor (`Nw`) in a `srcset` token list. */
const WIDTH_DESCRIPTOR_RE = /^(\d+)w,?$/;
/** Density descriptor (`2x`) in a `srcset` token list. */
const DENSITY_DESCRIPTOR_RE = /^\d+(?:\.\d+)?x,?$/;

export interface HostElementLike {
	readonly nodeType: number;
	readonly nodeName: string;
	readonly parentNode: unknown;
	readonly childNodes: ArrayLike<unknown>;
	getAttribute(name: string): string | null;
	readonly textContent: string | null;
}

/** Structural surface needed from one host node. */
export interface HostNodeLike {
	readonly nodeType: number;
	readonly nodeName: string;
	readonly childNodes: ArrayLike<unknown>;
	readonly textContent: string | null;
}

function isHostElement(node: HostNodeLike): node is HostElementLike {
	return node.nodeType === 1;
}

function hasClass(el: HostElementLike, className: string): boolean {
	const classValue = el.getAttribute('class');
	if (classValue === null) return false;
	return classValue.split(/\s+/).includes(className);
}

/** Best image source: highest `srcset` width descriptor, else `src`. */
function getBestImageSrc(el: HostElementLike): string {
	const srcset = el.getAttribute('srcset');
	if (srcset !== null && srcset !== '') {
		let bestUrl = '';
		let bestWidth = 0;
		// Tokenize by whitespace (CDN URLs can contain commas); `Nw` tokens
		// close a URL, mirroring the adapter's selection policy.
		const tokens = srcset.trim().split(/\s+/);
		const urlParts: string[] = [];
		for (const token of tokens) {
			const widthMatch = token.match(WIDTH_DESCRIPTOR_RE);
			if (widthMatch !== null) {
				const width = Number.parseInt(widthMatch[1] ?? '0', 10);
				if (urlParts.length > 0 && width > bestWidth) {
					const url = urlParts.join(' ').replace(/^,\s*/, '');
					if (url !== '') {
						bestWidth = width;
						bestUrl = url;
					}
				}
				urlParts.length = 0;
			} else if (DENSITY_DESCRIPTOR_RE.test(token)) {
				urlParts.length = 0;
			} else {
				urlParts.push(token);
			}
		}
		if (bestUrl !== '') return bestUrl;
	}
	return el.getAttribute('src') ?? '';
}

/** LaTeX trust heuristics used by this adapter. */
function isLikelyLatexSource(value: string): boolean {
	return /\\[a-zA-Z]+|[_^{}]|[$&]|\\\\|\\begin\{/.test(value);
}

function isTrustworthyLatexAttribute(value: string): boolean {
	if (isLikelyLatexSource(value)) return true;
	const trimmed = value.trim();
	if (trimmed === '') return false;
	// Rendered prose fragments are not LaTeX; keep simple symbolic text.
	return !/[a-zA-Z]{3,}-[a-zA-Z]{2,}/.test(trimmed);
}

/** Extract the TeX annotation text of a `<math>` element, when present. */
function annotationTex(el: HostElementLike): string | undefined {
	for (let index = 0; index < el.childNodes.length; index += 1) {
		const child = el.childNodes[index];
		if (typeof child !== 'object' || child === null) continue;
		const candidate = child as { nodeType?: number; nodeName?: string };
		if (candidate.nodeType !== 1 || (candidate.nodeName ?? '').toLowerCase() !== 'annotation') {
			continue;
		}
		const encoding = (child as HostElementLike).getAttribute('encoding');
		if (encoding === 'application/x-tex') {
			const text = (child as HostElementLike).textContent?.trim();
			if (text) return text;
		}
	}
	return undefined;
}

/** Extract embedded TeX from a serialized MathML payload string. */
function embeddedTex(mathML: string): string {
	const annotation = mathML.match(
		/<annotation[^>]*encoding="application\/x-tex"[^>]*>([\s\S]*?)<\/annotation>/i
	);
	if (annotation?.[1]?.trim()) return annotation[1].trim();
	const alttext = mathML.match(/<math[^>]*\salttext="([^"]*)"/i);
	if (alttext?.[1]?.trim()) return alttext[1].trim();
	return '';
}

/** Convert a serialized MathML payload when it has no embedded TeX source. */
function convertMathMLToLatex(mathML: string): string {
	try {
		const { MathMLToLaTeX } = require('mathml-to-latex') as {
			MathMLToLaTeX: { convert: (value: string) => string };
		};
		return MathMLToLaTeX.convert(mathML).trim();
	} catch {
		// The core browser bundle may omit the optional converter dependency.
		return '';
	}
}

/** Does the subtree contain presentational MathML child elements? */
function hasMathMLChildren(el: HostElementLike): boolean {
	const mathmlNames = new Set([
		'maction', 'menclose', 'merror', 'mfenced', 'mfrac', 'mi', 'mmultiscripts',
		'mn', 'mo', 'mover', 'mpadded', 'mphantom', 'mprescripts', 'mroot', 'mrow',
		'ms', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable',
		'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'none', 'semantics'
	]);
	for (let index = 0; index < el.childNodes.length; index += 1) {
		const child = el.childNodes[index];
		if (typeof child !== 'object' || child === null) continue;
		const candidate = child as { nodeType?: number; nodeName?: string };
		if (candidate.nodeType === 1 && mathmlNames.has((candidate.nodeName ?? '').toLowerCase())) {
			return true;
		}
	}
	return false;
}

/** Extract the LaTeX value of a `<math>` element (canonical trust order). */
function extractMathLatex(el: HostElementLike): string {
	const annotation = annotationTex(el);
	if (annotation !== undefined) return annotation;
	const latex = el.getAttribute('data-latex');
	const alttext = el.getAttribute('alttext');
	const hasMathML = hasMathMLChildren(el);
	if (latex !== null && latex !== '' && (!hasMathML || isTrustworthyLatexAttribute(latex))) {
		return latex.trim();
	}
	if (alttext !== null && alttext !== '' && (!hasMathML || isTrustworthyLatexAttribute(alttext))) {
		return alttext.trim();
	}
	if (latex !== null && latex !== '') return latex.trim();
	if (alttext !== null && alttext !== '') return alttext.trim();
	return '';
}

function hasLatexEnvironment(value: string): boolean {
	return /\\begin\{[^}]+\}/.test(value);
}

/**
 * Block-math formatting policy: a bare
 * matrix environment from MathML conversion is realigned as `aligned`.
 */
function formatBlockLatex(value: string): string {
	const latex = value.trim();
	if (latex === '') return latex;
	const bareMatrix = latex.match(/^\\begin\{matrix\}([\s\S]*?)\\end\{matrix\}$/);
	const matrixBody = bareMatrix?.[1];
	if (matrixBody !== undefined && !hasLatexEnvironment(matrixBody)) {
		return `\\begin{aligned}\n${matrixBody.trim()}\n\\end{aligned}`;
	}
	if (hasLatexEnvironment(latex)) return latex;
	if (latex.includes('\\\\') || latex.includes('&')) {
		return `\\begin{aligned}\n${latex}\n\\end{aligned}`;
	}
	return latex;
}

/** Structural parent test used for display-math detection. */
function parentElementOf(node: HostElementLike): HostElementLike | undefined {
	const parent = node.parentNode;
	if (typeof parent === 'object' && parent !== null && (parent as HostNodeLike).nodeType === 1) {
		return parent as HostElementLike;
	}
	return undefined;
}

/** Is this math element the only element child of its `<p>` parent? */
function isOnlyMathInParagraph(el: HostElementLike): boolean {
	const parent = parentElementOf(el);
	if (parent === undefined || (parent.nodeName ?? '').toLowerCase() !== 'p') return false;
	const elementChildren: HostElementLike[] = [];
	for (let index = 0; index < parent.childNodes.length; index += 1) {
		const child = parent.childNodes[index];
		if (typeof child === 'object' && child !== null && (child as HostNodeLike).nodeType === 1) {
			elementChildren.push(child as HostElementLike);
		}
	}
	if (elementChildren.length !== 1 || elementChildren[0] !== el) return false;
	for (let index = 0; index < parent.childNodes.length; index += 1) {
		const child = parent.childNodes[index] as HostNodeLike;
		if (child === el) continue;
		if (child.nodeType === 3 && (child.textContent ?? '').trim() === '') continue;
		return false;
	}
	return true;
}

/** YouTube/Twitter/X embed iframe → canonical watch/status URL. */
function embedImageUrl(src: string): string | undefined {
	if (/(?:youtube\.com|youtube-nocookie\.com|youtu\.be)/.test(src)) {
		const youtubeMatch = src.match(
			/(?:https?:\/\/)?(?:www\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/(?:embed\/|watch\?v=)?([a-zA-Z0-9_-]+)/
		);
		if (youtubeMatch?.[1]) {
			return `https://www.youtube.com/watch?v=${youtubeMatch[1]}`;
		}
	}
	const tweetDirect = src.match(
		/(?:https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\/([^/]+)\/status\/([0-9]+)/
	);
	if (tweetDirect?.[1] && tweetDirect[2]) {
		return `https://x.com/${tweetDirect[1]}/status/${tweetDirect[2]}`;
	}
	const tweetEmbed = src.match(
		/(?:https?:\/\/)?(?:platform\.)?twitter\.com\/embed\/Tweet\.html\?.*?id=([0-9]+)/
	);
	if (tweetEmbed?.[1]) {
		return `https://x.com/i/status/${tweetEmbed[1]}`;
	}
	return undefined;
}

/** Code language evidence order used by this adapter. */
function codeLanguage(pre: HostElementLike, code: HostElementLike | undefined): string | undefined {
	const candidates: Array<() => string | null> = [
		() => (code === undefined ? null : code.getAttribute('data-lang')),
		() => (code === undefined ? null : code.getAttribute('data-language')),
		() => {
			const classValue = code === undefined ? null : code.getAttribute('class');
			const match = classValue?.match(/language-(\w+)/);
			return match?.[1] ?? null;
		},
		() => pre.getAttribute('data-language')
	];
	for (const candidate of candidates) {
		const value = candidate();
		if (value !== null && value !== '') return value;
	}
	return undefined;
}

/** Find the first descendant `<code>` element (structural walk, no globals). */
function findCodeDescendant(el: HostElementLike): HostElementLike | undefined {
	for (let index = 0; index < el.childNodes.length; index += 1) {
		const child = el.childNodes[index];
		if (typeof child !== 'object' || child === null) continue;
		const candidate = child as HostNodeLike;
		if (candidate.nodeType !== 1) continue;
		const element = child as HostElementLike;
		const tag = (element.nodeName ?? '').toLowerCase();
		if (tag === 'code') return element;
		const nested = findCodeDescendant(element);
		if (nested !== undefined) return nested;
	}
	return undefined;
}

/** Options for {@link createStandardDomAdapter}. */
export interface StandardDomAdapterOptions {
	/** Fixed diagnostic codes only; source attributes/text never enter this channel. */
	readonly onDegradation?: (code: 'math-source-fallback' | 'footnote-definition-missing' | 'list-start-unsupported' | 'table-span-invalid') => void;
	/**
	 * Map from host footnote-reference marker key (the `fnref:` primary id)
	 * to the engine-minted definition id (`fn<n>`) the wiring resolved it
	 * to. References absent from a supplied map remain readable superscripts.
	 */
	readonly footnoteRefMap?: ReadonlyMap<string, string>;
}

/** Map one host node kind onto the port kind set. */
function portKindOf(node: HostNodeLike): CanonicalDomNodeKind {
	switch (node.nodeType) {
		case 1:
			return 'element';
		case 3:
			return 'text';
		case 4:
			return 'cdata-section';
		case 7:
			return 'processing-instruction';
		case 8:
			return 'comment';
		case 9:
			return 'document';
		case 10:
			return 'document-type';
		default:
			return 'document-fragment';
	}
}

/**
 * Compute the closed semantic role of one element, if any. This function is
 * the single place raw DOM evidence (`class`, `id`, `data-*`) is read; its
 * output is only ever a closed role with a restricted payload, so no raw
 * attribute value can leak into the Profile as a field name.
 */
function semanticsOf(
	el: HostElementLike,
	tagName: string,
	options: StandardDomAdapterOptions
): CanonicalElementSemantics | undefined {
	// Math payload markers (`math.recover` output) may be any element kind;
	// the recovered text content is the LaTeX source (MathML payloads keep
	// their embedded TeX annotation).
	const markerState = el.getAttribute('data-defuddle-math');
	if (markerState === 'recovered') {
		let latex = (el.textContent ?? '').trim();
		const markerFormat = el.getAttribute('data-defuddle-math-format');
		if (markerFormat === 'mathml' && latex !== '') {
			const embedded = embeddedTex(latex);
			if (embedded !== '') {
				latex = embedded;
			} else {
				const converted = convertMathMLToLatex(latex);
				if (converted === '') {
					options.onDegradation?.('math-source-fallback');
					// A failed conversion still contains MathML, not TeX. Preserve
					// its source as code so every exporter treats it as literal text.
					return el.getAttribute('data-defuddle-math-display') === 'block'
						? { role: 'code-block', value: latex }
						: { role: 'code-inline', value: latex };
				}
				latex = converted;
			}
		}
		latex = latex.trim();
		if (latex !== '') {
			const display = el.getAttribute('data-defuddle-math-display') === 'block';
			return display
				? { role: 'math-block', value: formatBlockLatex(latex) }
				: { role: 'math-inline', value: latex };
		}
	}
	switch (tagName) {
		case 'td': case 'th': {
			const span = (key: string): number | undefined => {
				const raw = el.getAttribute(key);
				if (raw === null) return undefined;
				const value = Number(raw);
				if (Number.isInteger(value) && value >= 1 && value <= 1000) return value;
				options.onDegradation?.('table-span-invalid');
				return undefined;
			};
			const rowSpan = span('rowspan');
			const colSpan = span('colspan');
			return { role: 'table-cell', header: tagName === 'th', ...(rowSpan === undefined ? {} : { rowSpan }), ...(colSpan === undefined ? {} : { colSpan }) };
		}
		case 'a': {
			const href = el.getAttribute('href');
			if (href === null || href === '') return undefined;
			const title = el.getAttribute('title');
			return title === null
				? { role: 'link', href }
				: { role: 'link', href, title };
		}
		case 'img': {
			const src = getBestImageSrc(el);
			if (src === '') return undefined;
			const alt = el.getAttribute('alt');
			const title = el.getAttribute('title');
			return {
				role: 'image',
				src,
				...(alt === null ? {} : { alt }),
				...(title === null ? {} : { title })
			};
		}
		case 'iframe': {
			const src = el.getAttribute('src');
			if (src === null) return undefined;
			const url = embedImageUrl(src);
			return url === undefined ? undefined : { role: 'image', src: url };
		}
		case 'video': {
			// RFC-6201 canonical media contract: collect the closed evidence
			// set — the `<video src>` attribute (when non-empty) followed by
			// each nested `<source src>` — plus poster and controls evidence.
			// Videos with no source candidates are dropped (no semantics),
			// so the canonicalizer never builds an empty media node.
			const sources: ProfileMediaSource[] = [];
			const src = el.getAttribute('src');
			if (src !== null && src !== '') sources.push({ src });
			for (let index = 0; index < el.childNodes.length; index += 1) {
				const child = el.childNodes[index];
				if (typeof child !== 'object' || child === null) continue;
				const candidate = child as HostNodeLike;
				if (candidate.nodeType !== 1) continue;
				if ((candidate.nodeName ?? '').toLowerCase() !== 'source') continue;
				const sourceEl = child as HostElementLike;
				const sourceSrc = sourceEl.getAttribute('src');
				if (sourceSrc === null || sourceSrc === '') continue;
				const type = sourceEl.getAttribute('type');
				sources.push(type === null || type === '' ? { src: sourceSrc } : { src: sourceSrc, type });
			}
			if (sources.length === 0) return undefined;
			const poster = el.getAttribute('poster');
			return {
				role: 'video',
				sources,
				controls: el.getAttribute('controls') !== null,
				...(poster === null || poster === '' ? {} : { poster })
			};
		}
		case 'ol': {
			const raw = el.getAttribute('start');
			const start = raw !== null && /^\+?\d+$/.test(raw.trim()) ? Number(raw) : undefined;
			if (raw !== null && (start === undefined || !Number.isInteger(start) || start < 0 || start > 999_999_999)) {
				options.onDegradation?.('list-start-unsupported');
			}
			return { role: 'list', ordered: true,
				...(start !== undefined && Number.isInteger(start) && start >= 0 && start <= 999_999_999 ? { start } : {}) };
		}
		case 'pre': {
			const code = findCodeDescendant(el);
			if (code === undefined) return undefined;
			const value = code.textContent ?? '';
			const language = codeLanguage(el, code);
			return {
				role: 'code-block',
				value,
				...(language === undefined ? {} : { language })
			};
		}
		case 'math': {
			const latex = extractMathLatex(el).trim();
			if (latex === '') return undefined;
			const display = el.getAttribute('display') === 'block' || isOnlyMathInParagraph(el);
			return display
				? { role: 'math-block', value: formatBlockLatex(latex) }
				: { role: 'math-inline', value: latex };
		}
		case 'sup': {
			const id = el.getAttribute('id');
			if (id !== null && id.startsWith('fnref:')) {
				const key = id.slice('fnref:'.length).toLowerCase();
				const map = options.footnoteRefMap;
				if (map === undefined) return { role: 'footnote-ref', reference: key };
				// The normalizer gives repeated markers an -N suffix. Prefer an
				// explicit destination, then the complete label, then that suffix.
				let destination: string | undefined;
				for (let index = 0; index < el.childNodes.length; index += 1) {
					const child = el.childNodes[index];
					if (typeof child !== 'object' || child === null) continue;
					const candidate = child as { nodeType?: number; nodeName?: string };
					if (candidate.nodeType !== 1 || candidate.nodeName?.toLowerCase() !== 'a') continue;
					const href = (child as HostElementLike).getAttribute('href');
					if (href?.startsWith('#fn:')) destination = href.slice(4).toLowerCase();
				}
				const mapped = (destination === undefined ? undefined : map.get(destination)) ??
					map.get(key) ?? map.get(key.replace(/-\d+$/, ''));
				if (mapped === undefined) options.onDegradation?.('footnote-definition-missing');
				return mapped === undefined ? { role: 'superscript' } : { role: 'footnote-ref', reference: mapped };
			}
			// A non-marker `sup` is a typographic superscript, never a footnote
			// reference: the closed inline role keeps the semantics explicit.
			return { role: 'superscript' };
		}
		case 'sub':
			return { role: 'subscript' };
		case 'div': {
			const callout = el.getAttribute('data-callout');
			if (callout === null || !hasClass(el, 'callout')) return undefined;
			const kind = asCalloutKind(callout);
			if (kind === undefined) return undefined;
			// Title evidence: `data-callout-title` (lifted by the bridge from
			// `.callout-title-inner`, or set by the recover handler); when absent,
			// default to the capitalized kind (the adapter's rule).
			const explicitTitle = el.getAttribute('data-callout-title')?.trim();
			const title = explicitTitle === undefined || explicitTitle === ''
				? kind.charAt(0).toUpperCase() + kind.slice(1)
				: explicitTitle;
			const fold = asCalloutFold(el.getAttribute('data-callout-fold'));
			return {
				role: 'callout',
				calloutKind: kind,
				title,
				...(fold === undefined ? {} : { fold })
			};
		}
		default:
			return undefined;
	}
}

/**
 * Create a restricted standard-DOM → canonical-port adapter. The returned
 * adapter reads the host tree through the structural surface only and never
 * mutates it; `childNodes` snapshots are static.
 */
export function createStandardDomAdapter(
	options: StandardDomAdapterOptions = {}
): DomCanonicalizerAdapter<HostNodeLike> {
	return {
		adapt(hostNode: HostNodeLike): CanonicalDomNode {
			const kind = portKindOf(hostNode);
			if (kind === 'element' && isHostElement(hostNode)) {
				const tagName = (hostNode.nodeName ?? '').toLowerCase();
				const semantics = semanticsOf(hostNode, tagName, options);
				const childNodes: CanonicalDomNode[] = [];
				for (let index = 0; index < hostNode.childNodes.length; index += 1) {
					const child = hostNode.childNodes[index];
					if (typeof child !== 'object' || child === null) continue;
					childNodes.push(this.adapt(child as HostNodeLike));
				}
				return freezeCanonicalDomNode({
					kind: 'element',
					tagName,
					...(tagName === 'li' && hostNode.getAttribute('data-h2w-checked') !== null ? { checked: hostNode.getAttribute('data-h2w-checked') === 'true' } : {}),
					...(hostNode.getAttribute('data-h2w-target') === null ? {} : { anchor: hostNode.getAttribute('data-h2w-target') ?? '' }),
					text: undefined,
					...(semantics === undefined ? {} : { semantics }),
					childNodes,
					location: undefined
				});
			}
			if (kind === 'text' || kind === 'cdata-section') {
				return freezeCanonicalDomNode({
					kind,
					tagName: undefined,
					text: hostNode.textContent ?? '',
					childNodes: [],
					location: undefined
				});
			}
			const childNodes: CanonicalDomNode[] = [];
			for (let index = 0; index < hostNode.childNodes.length; index += 1) {
				const child = hostNode.childNodes[index];
				if (typeof child !== 'object' || child === null) continue;
				childNodes.push(this.adapt(child as HostNodeLike));
			}
			return freezeCanonicalDomNode({
				kind,
				tagName: undefined,
				text: undefined,
				childNodes,
				location: undefined
			});
		}
	};
}

/** Inline-producing tags the unknown handler maps onto Profile inline nodes. */
const INLINE_STYLE_TAGS: ReadonlyMap<string, 'emphasis' | 'strong' | 'delete'> = new Map([
	['em', 'emphasis'],
	['i', 'emphasis'],
	['strong', 'strong'],
	['b', 'strong'],
	['del', 'delete'],
	['s', 'delete'],
	['strike', 'delete']
]);

/**
 * Tags that produce a structural block (or list item) when canonicalized in
 * a block slot. A subtree containing any of these is NOT inline-only and
 * keeps the block passthrough so its structure is not flattened into a
 * paragraph. Container tags (`div`, `span`, `article`, …) are deliberately
 * absent: by themselves they produce no block node.
 */
const BLOCK_PRODUCING_TAGS: ReadonlySet<string> = new Set([
	'p',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'ul',
	'ol',
	'li',
	'dl',
	'dt',
	'dd',
	'blockquote',
	'table',
	'thead',
	'tbody',
	'tfoot',
	'tr',
	'figure',
	'figcaption',
	'pre',
	'hr'
]);

/** Adapter semantic roles that produce a block node in a block slot. */
const BLOCK_SEMANTIC_ROLES: ReadonlySet<string> = new Set([
	'heading',
	'list',
	'code-block',
	'math-block',
	'callout',
	'table-cell',
	'video'
]);

/** Does this canonical subtree contain any block-producing child? */
function hasBlockProducingDescendant(node: CanonicalDomNode): boolean {
	if (node.kind !== 'element') return false;
	const tag = node.tagName ?? '';
	if (BLOCK_PRODUCING_TAGS.has(tag)) return true;
	if (node.semantics !== undefined && BLOCK_SEMANTIC_ROLES.has(node.semantics.role)) {
		return true;
	}
	for (const child of node.childNodes) {
		if (hasBlockProducingDescendant(child)) return true;
	}
	return false;
}

/**
 * Unknown-node handler for the standard-DOM production wiring. Everything
 * the structural canonicalizer does not know routes here:
 *
 * - `hr` → thematic break; `br` → hard break.
 * - `em`/`i`, `strong`/`b`, `del`/`s`/`strike` → the matching inline nodes.
 * - every other element (containers like `div`/`span`/`article`, kept raw
 *   HTML like `sup`/`sub`/`svg`/`video`, unknown custom elements) is a
 *   transparent structural passthrough: its children are canonicalized in
 *   the same slot, so content is preserved even where the adapter does
 *   not keep the raw HTML.
 */
export function standardDomUnknownHandler(context: UnknownNodeContext): ReturnType<UnknownNodeHandler> {
	const node = context.node;
	if (node.kind !== 'element') return undefined;
	const tagName = node.tagName ?? '';
	if (tagName === 'hr') {
		return createThematicBreakNode(context.mintNodeId());
	}
	if (tagName === 'br') {
		return createBreakNode(context.mintNodeId());
	}
	const inlineStyle = INLINE_STYLE_TAGS.get(tagName);
	if (inlineStyle !== undefined) {
		// Invalid HTML may put paragraphs inside an inline style. The block
		// slot cannot accept a bare emphasis node: retain its safe blocks and
		// report the unsupported wrapper instead of dropping all its text.
		if (context.slot === 'block') {
			return createUnknownBlockNode(context.mintNodeId(), 'inline-style-around-block', context.canonicalizeBlock(node.childNodes));
		}
		const children = context.canonicalizeInline(node.childNodes);
		if (inlineStyle === 'emphasis') return createEmphasisNode(context.mintNodeId(), children);
		if (inlineStyle === 'strong') return createStrongNode(context.mintNodeId(), children);
		return createDeleteNode(context.mintNodeId(), children);
	}
	// Inline-only container in a block slot: an unknown element whose
	// subtree contains no block-producing child (e.g. `div.comment-metadata`
	// with only text/`span`/`strong`/`a` content) is wrapped into one
	// paragraph so its inline semantics survive the slot crossing. The
	// element itself is canonicalized in the inline slot (not just its
	// children) so a tag that carries its own inline role in the
	// canonicalizer — the `code` tag fallback — keeps that role (e.g. a
	// `<dt>`'s structural block passthrough routes a bare `<code>` here).
	// Plain containers stay transparent: their inline-slot passthrough
	// canonicalizes exactly the same children as before. Raw DOM attributes
	// still never cross: only canonicalized inline nodes enter the paragraph.
	if (context.slot === 'block' && !hasBlockProducingDescendant(node)) {
		const paragraphId = context.mintNodeId();
		const inline = context.canonicalizeInline([node]);
		if (inline.length > 0) {
			return createParagraphNode(paragraphId, inline);
		}
		return undefined;
	}
	// Structural passthrough in the requested slot.
	return context.slot === 'inline'
		? context.canonicalizeInline(node.childNodes)
		: context.canonicalizeBlock(node.childNodes);
}

/** The unknown-node handler as a ready-to-use `UnknownNodeHandler` value. */
export const standardDomAdapterUnknownHandler: UnknownNodeHandler = standardDomUnknownHandler;
