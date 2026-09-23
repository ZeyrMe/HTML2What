/**
 * RFC-4402 Story A — math evidence reader.
 *
 * Reads one math candidate element through the RFC-4201 structural
 * `DomElement` port and returns typed evidence (`MathEvidence`) covering:
 * native MathML, KaTeX MathML + TeX annotation, MathJax v2/v3 assistive
 * MathML, MathJax TeX scripts, MathJax v3 CHTML render trees (reconstructed
 * MathML), MathJax SVG labels, `data-mathml` / `data-latex` / `data-math` /
 * `data-tex` / `data-entry` attributes, and image `alt`/`src` LaTeX.
 *
 * Story A scope guards:
 * - Read-only: the reader never mutates the tree, never calls adapter write
 *   operations, and never observes live collections (the port snapshots
 *   them). No DOM, host global, or concrete DOM implementation is touched.
 * - Boundary-narrow: the only inputs are the candidate `DomElement` (plus
 *   its structural `parent` for sibling TeX scripts). The output carries
 *   formula payloads only — never page prose, never Markdown, never a
 *   Profile. No exporter is imported or reachable.
 * - Hidden semantics survive: representations hidden via `style
 *   display:none`, `aria-hidden`, or engine a11y containers are reported
 *   with `hidden`/`hiddenReason` instead of being dropped.
 * - Duplicates identifiable: every representation carries a `groupKey`;
 *   shared keys are surfaced in `duplicateGroupKeys`.
 * - Fail-closed: non-element input and pathologically large subtrees
 *   return structured errors; user-shaped input never throws.
 * - Runtime public API: nothing here is re-exported by `src/node.ts` (the public entry) /
 *   the public entries (`src/node.ts` / `src/browser.ts`); the migration reader stays engine-internal until
 *   Story C flips the family.
 *
 * No `any`, no type-escape assertions, no metaprogramming.
 */

import type { DomElement, DomNode } from '../contracts';
import type {
	MathDisplay,
	MathEngine,
	MathEvidence,
	MathEvidenceErrorCode,
	MathEvidenceResult,
	MathHiddenReason,
	MathPayloadFormat,
	MathRepresentation,
	MathRepresentationKind,
	MathSourceKind,
} from './evidence-contracts';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/**
 * Maximum nodes visited while reading one candidate. Guards against
 * pathologically large render trees; exceeding it fails closed with
 * `'too-large'` rather than scanning unboundedly.
 */
export const MAX_MATH_EVIDENCE_NODES = 5000;

/** Maximum payload length retained per representation (defense in depth). */
export const MAX_MATH_PAYLOAD_LENGTH = 100_000;

// ---------------------------------------------------------------------------
// Small structural helpers (pure, budget-guarded)
// ---------------------------------------------------------------------------

function isElementNode(node: DomNode): node is DomElement {
	return node.nodeKind === 'element';
}

/** Structural type guard for the RFC-4201 element port; no casts needed. */
function isDomElementValue(value: unknown): value is DomElement {
	if (typeof value !== 'object' || value === null) return false;
	return (value as { readonly nodeKind?: unknown }).nodeKind === 'element';
}

function attr(element: DomElement, name: string): string | undefined {
	const value = element.attributes[name];
	return value === '' ? undefined : value;
}

function classTokens(element: DomElement): readonly string[] {
	const raw = attr(element, 'class');
	if (raw === undefined) return [];
	return raw.trim().split(/\s+/);
}

function hasClass(element: DomElement, token: string): boolean {
	return classTokens(element).includes(token);
}

interface WalkBudget {
	visited: number;
}

interface WalkState {
	budget: WalkBudget;
	exceeded: boolean;
}

/** Depth-first element walk over a subtree, guarded by the visit budget. */
function walkElements(root: DomElement, state: WalkState, visit: (el: DomElement) => void): void {
	const stack: DomElement[] = [root];
	while (stack.length > 0) {
		const current = stack.pop();
		if (!current) continue;
		state.budget.visited += 1;
		if (state.budget.visited > MAX_MATH_EVIDENCE_NODES) {
			state.exceeded = true;
			return;
		}
		visit(current);
		for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
			const child = current.childNodes[i];
			if (child !== undefined && isElementNode(child)) stack.push(child);
		}
	}
}

/** First descendant element matching `predicate`, or `undefined`. */
function findDescendant(
	root: DomElement,
	state: WalkState,
	predicate: (el: DomElement) => boolean,
): DomElement | undefined {
	let found: DomElement | undefined;
	walkElements(root, state, (el) => {
		if (found === undefined && predicate(el)) found = el;
	});
	return found;
}


// ---------------------------------------------------------------------------
// Hidden detection (recorded, never dropped)
// ---------------------------------------------------------------------------

function hiddenReasonFor(
	element: DomElement,
	ancestors: readonly DomElement[],
): MathHiddenReason | undefined {
	// Engine a11y containers are hidden by engine CSS even without inline
	// styles — flag them so Story B knows the semantic copy is invisible.
	for (const node of [element, ...ancestors]) {
		if (
			node.tagName === 'mjx-assistive-mml' ||
			hasClass(node, 'MJX_Assistive_MathML') ||
			hasClass(node, 'katex-mathml')
		) {
			return 'a11y-container';
		}
	}
	for (const node of [element, ...ancestors]) {
		const style = attr(node, 'style');
		if (style !== undefined && /display\s*:\s*none/i.test(style)) {
			return 'style-display-none';
		}
		if (attr(node, 'aria-hidden') === 'true') {
			return 'aria-hidden';
		}
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// MathML serialization (pure)
// ---------------------------------------------------------------------------

/** Escape text for XML/MathML serialization. */
function escapeText(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Escape an attribute value for XML/MathML serialization. */
function escapeAttribute(value: string): string {
	return escapeText(value).replace(/"/g, '&quot;');
}

/**
 * Serialize a `DomElement` subtree as (X)HTML-ish markup. Read-only: the
 * tree is walked, never mutated. Attributes are escaped at the point of
 * interpolation, so payload values can never inject new markup.
 */
function serializeSubtree(element: DomElement, state: WalkState): string {
	state.budget.visited += 1;
	if (state.budget.visited > MAX_MATH_EVIDENCE_NODES) {
		state.exceeded = true;
		return '';
	}
	const attrs = Object.keys(element.attributes)
		.sort()
		.map((name) => ` ${name}="${escapeAttribute(element.attributes[name] ?? '')}"`)
		.join('');
	const children = element.childNodes
		.map((child) => {
			if (child.nodeKind === 'element') return serializeSubtree(child, state);
			return escapeText(child.text);
		})
		.join('');
	return `<${element.tagName}${attrs}>${children}</${element.tagName}>`;
}

// ---------------------------------------------------------------------------
// CHTML (mjx-*) → MathML reconstruction
// ---------------------------------------------------------------------------

/** Plain MathML tree node used while reconstructing from `mjx-*` trees. */
type MathTreeNode =
	| { readonly tag: string; readonly children: readonly MathTreeNode[] }
	| { readonly text: string };

// Math glyphs use the Mathematical Alphanumeric Symbols block; NFKC folds
// them back to plain letters. Invisible operators carry no LaTeX and drop.
const INVISIBLE_MATH_CHARS = /[⁡⁢⁣⁤]/g;

function normalizeMathGlyphs(value: string): string {
	return value.normalize('NFKC').replace(INVISIBLE_MATH_CHARS, '');
}

const MJX_TOKEN_TAGS = new Set(['mi', 'mo', 'mn', 'mtext', 'ms', 'mspace']);
const MJX_STRUCTURAL_TAGS = new Set([
	'mrow', 'mstyle', 'mpadded', 'mphantom', 'menclose', 'merror',
	'mtable', 'mtr', 'mtd', 'mlabeledtr',
]);
const MJX_DROP_TAGS = new Set([
	'mjx-nstrut', 'mjx-dstrut', 'mjx-strut', 'mjx-line', 'mjx-spacer',
	'mjx-break', 'mjx-mark',
]);

const el = (tag: string, children: readonly MathTreeNode[]): MathTreeNode => ({ tag, children });
const tx = (text: string): MathTreeNode => ({ text });

function directChild(node: DomElement, tag: string): DomElement | undefined {
	for (const child of node.childNodes) {
		if (isElementNode(child) && child.tagName === tag) return child;
	}
	return undefined;
}

function descendantByTag(node: DomElement, tag: string): DomElement | undefined {
	const stack: DomElement[] = childElements(node);
	while (stack.length > 0) {
		const current = stack.pop();
		if (current === undefined) continue;
		if (current.tagName === tag) return current;
		stack.push(...childElements(current));
	}
	return undefined;
}

function childElements(node: DomElement | undefined): DomElement[] {
	if (node === undefined) return [];
	const out: DomElement[] = [];
	for (const child of node.childNodes) if (isElementNode(child)) out.push(child);
	return out;
}

function flattenMjxChildren(
	node: DomElement | undefined,
	skip: DomElement | undefined,
	state: WalkState,
): MathTreeNode[] {
	const out: MathTreeNode[] = [];
	for (const child of childElements(node)) {
		if (child === skip) continue;
		state.budget.visited += 1;
		if (state.budget.visited > MAX_MATH_EVIDENCE_NODES) {
			state.exceeded = true;
			return out;
		}
		out.push(...convertMjxNode(child, state));
	}
	return out;
}

function wrapParts(parts: readonly MathTreeNode[]): MathTreeNode {
	const only = parts[0];
	if (parts.length === 1 && only !== undefined) return only;
	return el('mrow', parts);
}

function convertMjxNode(node: DomElement, state: WalkState): MathTreeNode[] {
	const tag = node.tagName;
	if (tag === 'mjx-c') {
		const text = normalizeMathGlyphs(node.textContent);
		return text !== '' ? [tx(text)] : [];
	}
	if (MJX_DROP_TAGS.has(tag)) return [];
	if (!tag.startsWith('mjx-')) return [];
	const name = tag.slice(4);

	if (MJX_TOKEN_TAGS.has(name)) {
		const text = normalizeMathGlyphs(node.textContent);
		if (text === '' && name !== 'mspace') return [];
		return [el(name, text !== '' ? [tx(text)] : [])];
	}
	if (MJX_STRUCTURAL_TAGS.has(name)) {
		return [el(name, flattenMjxChildren(node, undefined, state))];
	}

	switch (name) {
		case 'mfrac': {
			const num = wrapParts(flattenMjxChildren(descendantByTag(node, 'mjx-num'), undefined, state));
			const den = wrapParts(flattenMjxChildren(descendantByTag(node, 'mjx-den'), undefined, state));
			return [el('mfrac', [num, den])];
		}
		case 'msqrt': {
			const box = descendantByTag(node, 'mjx-box');
			return [el('msqrt', flattenMjxChildren(box ?? node, undefined, state))];
		}
		case 'msub':
		case 'msup': {
			const script = directChild(node, 'mjx-script');
			const base = wrapParts(flattenMjxChildren(node, script, state));
			const sup = wrapParts(flattenMjxChildren(script, undefined, state));
			return [el(name, [base, sup])];
		}
		case 'msubsup': {
			const script = directChild(node, 'mjx-script');
			const base = wrapParts(flattenMjxChildren(node, script, state));
			const parts = flattenMjxChildren(script, undefined, state);
			const sub = parts.length > 1 ? wrapParts([parts[parts.length - 1] ?? tx('')]) : wrapParts(parts);
			const sup = parts.length > 1 ? wrapParts([parts[0] ?? tx('')]) : el('mrow', []);
			return [el('msubsup', [base, sub, sup])];
		}
		case 'munder':
		case 'mover':
		case 'munderover': {
			const base = wrapParts(flattenMjxChildren(descendantByTag(node, 'mjx-base'), undefined, state));
			const under = flattenMjxChildren(descendantByTag(node, 'mjx-under'), undefined, state);
			const over = flattenMjxChildren(descendantByTag(node, 'mjx-over'), undefined, state);
			if (name === 'munder') return [el('munder', [base, wrapParts(under)])];
			if (name === 'mover') return [el('mover', [base, wrapParts(over)])];
			return [el('munderover', [base, wrapParts(under), wrapParts(over)])];
		}
		default:
			return flattenMjxChildren(node, undefined, state);
	}
}

function serializeMathTree(node: MathTreeNode): string {
	if ('text' in node) return escapeText(node.text);
	return `<${node.tag}>${node.children.map(serializeMathTree).join('')}</${node.tag}>`;
}

/**
 * Rebuild a MathML string from a MathJax CHTML `mjx-math` render tree.
 * Returns `undefined` when nothing is recoverable (e.g. `mjx-lazy`).
 */
function reconstructMathMLFromMjx(
	mjxMath: DomElement,
	state: WalkState,
): { readonly mathml: string; readonly isBlock: boolean } | undefined {
	const children: MathTreeNode[] = [];
	for (const child of childElements(mjxMath)) {
		state.budget.visited += 1;
		if (state.budget.visited > MAX_MATH_EVIDENCE_NODES) {
			state.exceeded = true;
			return undefined;
		}
		children.push(...convertMjxNode(child, state));
	}
	if (children.length === 0) return undefined;
	const isBlock = attr(mjxMath, 'display') === 'true';
	const display = isBlock ? ' display="block"' : '';
	const mathml = `<math xmlns="http://www.w3.org/1998/Math/MathML"${display}>${children
		.map(serializeMathTree)
		.join('')}</math>`;
	return { mathml, isBlock };
}

// ---------------------------------------------------------------------------
// Image src LaTeX extraction (pure port; reader must stay DOM-free)
// ---------------------------------------------------------------------------

const LOOKS_LIKE_LATEX_RE = /\\[a-zA-Z]{2,}/;
const LATEX_PARAM_NAMES = ['latex', 'chl', 'tex', 'eq', 'math'] as const;

function decodeLatex(raw: string): string | undefined {
	try {
		const decoded = decodeURIComponent(raw.replace(/\+/g, ' '));
		return LOOKS_LIKE_LATEX_RE.test(decoded) ? decoded : undefined;
	} catch {
		return undefined;
	}
}

/** Extract LaTeX from an image `src` URL (rendering-service query/path). */
export function extractLatexFromSrcUrl(src: string): string | undefined {
	for (const param of LATEX_PARAM_NAMES) {
		const match = src.match(new RegExp(`[?&]${param}=([^&#]+)`, 'i'));
		const encoded = match?.[1];
		if (encoded !== undefined) {
			const latex = decodeLatex(encoded);
			if (latex !== undefined) return latex;
		}
	}
	const queryMatch = src.match(/\?([^#]+)/);
	const query = queryMatch?.[1];
	if (query !== undefined) {
		const latex = decodeLatex(query);
		if (latex !== undefined) return latex;
	}
	const pathPart = src.split('?')[0] ?? '';
	const segments = pathPart.split('/');
	for (let i = segments.length - 1; i >= 0; i -= 1) {
		const segment = segments[i];
		if (segment !== undefined && /%5[Cc]/.test(segment)) {
			const latex = decodeLatex(segment);
			if (latex !== undefined) return latex;
		}
	}
	return undefined;
}

// ---------------------------------------------------------------------------
// Priority, display, engine, dedupe keys
// ---------------------------------------------------------------------------

/** Higher wins. Visual/failed presence-only evidence ranks below semantics. */
const REPRESENTATION_PRIORITY: Readonly<Record<MathRepresentationKind, number>> = {
	'katex-annotation': 110,
	'mathjax-tex-script': 100,
	'data-latex': 95,
	'native-mathml': 90,
	'mathjax-assistive-mathml': 85,
	'data-mathml': 80,
	'katex-mathml': 70,
	'mathjax-chtml-mathml': 60,
	'mathjax-svg': 50,
	'image-alt-latex': 40,
	'image-src-latex': 30,
};

/** Formula images that are the only content of a paragraph are display math. */
function isOnlyElementInParagraph(element: DomElement, ancestors: readonly DomElement[]): boolean {
	const parent = ancestors[0];
	if (parent?.tagName !== 'p') return false;
	const elementChildren = parent.childNodes.filter(isElementNode);
	if (elementChildren.length !== 1 || elementChildren[0] !== element) return false;
	return parent.childNodes.every((child) =>
		child === element || (child.nodeKind === 'text' && child.text.trim() === '')
	);
}

function isBlockCandidate(element: DomElement, ancestors: readonly DomElement[]): boolean {
	if (element.tagName === 'img' && isOnlyElementInParagraph(element, ancestors)) return true;
	for (const node of [element, ...ancestors]) {
		const display = attr(node, 'display');
		if (display === 'block' || display === 'true') return true;
		if (attr(node, 'data-display') === 'block') return true;
		for (const token of classTokens(node)) {
			if (
				token === 'math-block' ||
				token === 'math-display' ||
				(token === 'math' && node.tagName === 'div') ||
				token === 'katex-display' ||
				token === 'MathJax_Display' ||
				token === 'mwe-math-fallback-image-display' ||
				token === 'mwe-math-mathml-display' ||
				token === 'disp-formula'
			) {
				return true;
			}
		}
	}
	return false;
}

function isInlineCandidate(element: DomElement, ancestors: readonly DomElement[]): boolean {
	for (const node of [element, ...ancestors]) {
		if (attr(node, 'display') === 'inline') return true;
		for (const token of classTokens(node)) {
			if (
				(token === 'math' && node.tagName !== 'div') ||
				token === 'math-inline' ||
				token === 'katex' ||
				token === 'mwe-math-fallback-image-inline' ||
				token === 'mwe-math-mathml-inline'
			) {
				return true;
			}
		}
	}
	return false;
}

/** Ancestors of the candidate inside the working subtree (bounded depth). */
function ancestorChain(element: DomElement): DomElement[] {
	const chain: DomElement[] = [];
	let current = element.parent;
	while (current !== null && chain.length < 64) {
		chain.push(current);
		current = current.parent;
	}
	return chain;
}

function detectEngine(element: DomElement, ancestors: readonly DomElement[]): MathEngine {
	for (const node of [element, ...ancestors]) {
		if (hasClass(node, 'katex') || node.tagName === 'katex-mathml' || attr(node, 'data-katex') !== undefined) {
			return 'katex';
		}
		if (node.tagName === 'mjx-container' || node.tagName.startsWith('mjx-')) return 'mathjax-v3';
		for (const token of classTokens(node)) {
			if (token === 'MathJax' || token.startsWith('MathJax_')) return 'mathjax-v2';
		}
	}
	if (element.tagName === 'math') return 'mathml';
	if (element.tagName === 'img') return 'image';
	return 'unknown';
}

function normalizeLatexKey(latex: string): string {
	return latex.replace(/\s+/g, '');
}

function mathmlTextKey(mathml: string): string {
	return mathml.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
}

function groupKeyFor(
	kind: MathRepresentationKind,
	format: 'mathml' | 'latex',
	payload: string,
): string {
	if (format === 'latex') return `tex:${normalizeLatexKey(payload)}`;
	return `mathml:${mathmlTextKey(payload)}`;
}

function clampPayload(payload: string): string {
	return payload.length > MAX_MATH_PAYLOAD_LENGTH
		? payload.slice(0, MAX_MATH_PAYLOAD_LENGTH)
		: payload;
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

function failure(code: MathEvidenceErrorCode, message: string): MathEvidenceResult {
	return { ok: false, error: Object.freeze({ code, message }) };
}

interface PendingRepresentation {
	readonly kind: MathRepresentationKind;
	readonly sourceKind: MathSourceKind;
	readonly format: MathPayloadFormat;
	readonly payload: string;
	readonly display: MathDisplay;
	readonly role: 'semantic' | 'visual';
	readonly anchor: DomElement;
	readonly altText?: string;
}

function texAnnotationIn(root: DomElement, state: WalkState): string | undefined {
	const annotation = findDescendant(
		root,
		state,
		(n) => n.tagName === 'annotation' && attr(n, 'encoding') === 'application/x-tex',
	);
	const text = annotation?.textContent.trim();
	return text !== undefined && text !== '' ? text : undefined;
}

function siblingTexScript(element: DomElement): DomElement | undefined {
	const parent = element.parent;
	if (parent === null) return undefined;
	for (const child of parent.childNodes) {
		if (!isElementNode(child)) continue;
		if (child === element) continue;
		const type = attr(child, 'type');
		if (child.tagName === 'script' && type !== undefined && type.startsWith('math/tex')) {
			return child;
		}
	}
	return undefined;
}

/**
 * Read typed math evidence from one candidate element.
 *
 * Total and read-only: never throws, never mutates. Bad input
 * (non-element) and oversized subtrees fail closed with structured errors.
 * An element that is math-shaped but unrecoverable yields an empty
 * representation list with `sourceKind: 'failed'` (Story B's image
 * fallback input), not an error.
 */
export function readMathEvidence(input: unknown): MathEvidenceResult {
	if (!isDomElementValue(input)) {
		return failure('not-an-element', 'math evidence reader expects a structural DomElement');
	}
	const element = input;

	const state: WalkState = { budget: { visited: 0 }, exceeded: false };
	const pending: PendingRepresentation[] = [];

	const collect = (
		rep: Omit<PendingRepresentation, 'anchor'> & { readonly anchor?: DomElement },
	): void => {
		pending.push({ ...rep, anchor: rep.anchor ?? element });
	};

	const tag = element.tagName;
	const ancestors = ancestorChain(element);
	const block = isBlockCandidate(element, ancestors);
	const inline = isInlineCandidate(element, ancestors);
	const display: MathDisplay = block ? 'block' : inline ? 'inline' : 'unknown';

	// 1. Native MathML (`<math>`).
	if (tag === 'math') {
		collect({
			kind: 'native-mathml',
			sourceKind: 'exact',
			format: 'mathml',
			payload: clampPayload(serializeSubtree(element, state)),
			display,
			role: 'semantic',
			altText: attr(element, 'alttext'),
		});
	}

	// 2. `data-mathml` attribute (serialized MathML, passed through opaque —
	// the reader never parses HTML; basic sanity check only).
	const dataMathml = attr(element, 'data-mathml');
	if (dataMathml !== undefined && /^\s*<math[\s>]/i.test(dataMathml)) {
		collect({
			kind: 'data-mathml',
			sourceKind: 'exact',
			format: 'mathml',
			payload: clampPayload(dataMathml.trim()),
			display,
			role: 'semantic',
		});
	}

	// 3. LaTeX data attributes (`data-latex`, `data-math`, `data-tex`) and
	// the Hurmut/Hurmet `data-entry` convention on a `.hurmet-tex` parent.
	const dataLatex =
		attr(element, 'data-latex') ??
		attr(element, 'data-math') ??
		attr(element, 'data-tex') ??
		(ancestors[0] !== undefined && hasClass(ancestors[0], 'hurmet-tex')
			? attr(ancestors[0], 'data-entry')
			: undefined);
	if (dataLatex !== undefined && dataLatex.trim() !== '') {
		collect({
			kind: 'data-latex',
			sourceKind: 'exact',
			format: 'latex',
			payload: clampPayload(dataLatex.trim()),
			display,
			role: 'semantic',
		});
	}

	// 4. MathJax assistive MathML (v2 `.MJX_Assistive_MathML`, v3
	// `mjx-assistive-mml`).
	const assistive = findDescendant(
		element,
		state,
		(n) => n.tagName === 'mjx-assistive-mml' || hasClass(n, 'MJX_Assistive_MathML'),
	);
	if (assistive !== undefined) {
		const mathEl = findDescendant(assistive, state, (n) => n.tagName === 'math');
		if (mathEl !== undefined) {
			const mathDisplay =
				attr(mathEl, 'display') === 'block' || attr(assistive, 'display') === 'block'
					? ('block' as const)
					: display;
			collect({
				kind: 'mathjax-assistive-mathml',
				sourceKind: 'exact',
				format: 'mathml',
				payload: clampPayload(serializeSubtree(mathEl, state)),
				display: mathDisplay,
				role: 'semantic',
				anchor: assistive,
				altText: attr(mathEl, 'alttext'),
			});
		}
	}

	// 5. KaTeX: hidden `.katex-mathml` MathML copy + TeX annotation.
	const katexMathmlContainer = findDescendant(element, state, (n) => hasClass(n, 'katex-mathml'));
	if (katexMathmlContainer !== undefined) {
		const mathEl = findDescendant(katexMathmlContainer, state, (n) => n.tagName === 'math');
		if (mathEl !== undefined) {
			collect({
				kind: 'katex-mathml',
				sourceKind: 'exact',
				format: 'mathml',
				payload: clampPayload(serializeSubtree(mathEl, state)),
				display,
				role: 'semantic',
				anchor: katexMathmlContainer,
				altText: attr(mathEl, 'alttext'),
			});
		}
	}
	const annotationTex =
		tag === 'math' || tag === 'annotation'
			? undefined
			: texAnnotationIn(element, state);
	if (annotationTex !== undefined) {
		collect({
			kind: 'katex-annotation',
			sourceKind: 'exact',
			format: 'latex',
			payload: clampPayload(annotationTex),
			display,
			role: 'semantic',
		});
	}

	// 6. TeX scripts: the element itself, or a sibling script next to a
	// rendered MathJax preview.
	const texScript = tag === 'script' && attr(element, 'type')?.startsWith('math/tex')
		? element
		: siblingTexScript(element);
	if (texScript !== undefined) {
		const scriptType = attr(texScript, 'type') ?? '';
		const text = texScript.textContent.trim();
		if (text !== '') {
			collect({
				kind: 'mathjax-tex-script',
				sourceKind: 'exact',
				format: 'latex',
				payload: clampPayload(text),
				display: scriptType.includes('mode=display') ? 'block' : display,
				role: 'semantic',
				anchor: texScript,
			});
		}
	}

	// 7. MathJax v3 CHTML render tree (no assistive MathML left on the page):
	// reconstruct MathML from the `mjx-*` tree. Unrendered `mjx-lazy`
	// placeholders yield nothing and fall through to the failed record.
	const mjxMath =
		tag === 'mjx-math'
			? element
			: findDescendant(element, state, (n) => n.tagName === 'mjx-math');
	if (mjxMath !== undefined) {
		const reconstructed = reconstructMathMLFromMjx(mjxMath, state);
		if (reconstructed !== undefined) {
			collect({
				kind: 'mathjax-chtml-mathml',
				sourceKind: 'reconstructed',
				format: 'mathml',
				payload: clampPayload(reconstructed.mathml),
				display: reconstructed.isBlock ? 'block' : display,
				role: 'semantic',
			});
		}
	}

	// 8. MathJax SVG output: no textual MathML exists; recover the label
	// only when it carries usable TeX, otherwise record presence-only.
	if (hasClass(element, 'MathJax_SVG') || attr(element, 'jax') === 'SVG') {
		const svg = findDescendant(element, state, (n) => n.tagName === 'svg');
		const label =
			(attr(svg ?? element, 'aria-label') ?? '') ||
			(findDescendant(svg ?? element, state, (n) => n.tagName === 'title')?.textContent.trim() ?? '');
		if (label !== '' && LOOKS_LIKE_LATEX_RE.test(label)) {
			collect({
				kind: 'mathjax-svg',
				sourceKind: 'reconstructed',
				format: 'latex',
				payload: clampPayload(label),
				display,
				role: 'semantic',
			});
		} else {
			collect({
				kind: 'mathjax-svg',
				sourceKind: 'failed',
				format: 'none',
				payload: '',
				display,
				role: 'visual',
			});
		}
	}

	// 9. Image formulas: `alt` LaTeX first, then LaTeX rendering-service
	// `src` URLs.
	if (tag === 'img') {
		const alt = attr(element, 'alt');
		if (alt !== undefined && alt.trim() !== '') {
			collect({
				kind: 'image-alt-latex',
				sourceKind: 'exact',
				format: 'latex',
				payload: clampPayload(alt.trim()),
				display,
				role: 'semantic',
			});
		}
		const src = attr(element, 'src');
		if (src !== undefined) {
			const latex = extractLatexFromSrcUrl(src);
			if (latex !== undefined) {
				collect({
					kind: 'image-src-latex',
					sourceKind: 'reconstructed',
					format: 'latex',
					payload: clampPayload(latex),
					display,
					role: 'semantic',
				});
			}
		}
	}

	if (state.exceeded) {
		return failure(
			'too-large',
			`math candidate subtree exceeds ${MAX_MATH_EVIDENCE_NODES} visited nodes`,
		);
	}

	// Materialize representations with hidden flags and group keys. When a
	// candidate yields multiple representations (e.g. KaTeX MathML + TeX
	// annotation of one formula) they are duplicates by construction, so every
	// key is namespaced with `candidate:` for Story B dedupe; otherwise the
	// key identifies the payload itself.
	const namespaced = pending.length > 1;
	const representations: MathRepresentation[] = pending.map((rep) => {
		const anchorAncestors = rep.anchor === element ? ancestors : ancestorChain(rep.anchor);
		const hiddenReason = hiddenReasonFor(rep.anchor, anchorAncestors);
		const baseKey =
			rep.format === 'none'
				? `rep:${rep.kind}`
				: groupKeyFor(rep.kind, rep.format, rep.payload);
		const groupKey = namespaced ? `candidate:${baseKey}` : baseKey;
		return Object.freeze({
			kind: rep.kind,
			sourceKind: rep.sourceKind,
			format: rep.format,
			payload: rep.payload,
			display: rep.display,
			role: rep.role,
			hidden: hiddenReason !== undefined,
			...(hiddenReason !== undefined ? { hiddenReason } : {}),
			...(rep.altText !== undefined ? { altText: rep.altText } : {}),
			groupKey,
		});
	});

	// Priority order: stable sort by priority, then by collection order.
	const ordered = representations
		.map((rep, index) => ({ rep, index }))
		.sort((a, b) => {
			const diff = REPRESENTATION_PRIORITY[b.rep.kind] - REPRESENTATION_PRIORITY[a.rep.kind];
			return diff !== 0 ? diff : a.index - b.index;
		})
		.map((entry) => entry.rep);

	// Duplicate group keys: keys carried by more than one representation.
	const keyCounts = new Map<string, number>();
	for (const rep of ordered) keyCounts.set(rep.groupKey, (keyCounts.get(rep.groupKey) ?? 0) + 1);
	const duplicateGroupKeys = [...keyCounts.entries()]
		.filter(([, count]) => count > 1)
		.map(([key]) => key)
		.sort();

	const primaryIndex = ordered.length > 0 ? 0 : -1;
	const primary = ordered[0];
	const sourceKind = primary !== undefined ? primary.sourceKind : 'failed';

	const value: MathEvidence = Object.freeze({
		representations: Object.freeze(ordered),
		primaryIndex,
		display: primary?.display ?? display,
		engine: detectEngine(element, ancestors),
		sourceKind,
		duplicateGroupKeys: Object.freeze(duplicateGroupKeys),
	});
	return { ok: true, value };
}

/**
 * Cheap presence check mirroring the legacy `mathFastCheck` selector, but
 * expressed structurally. Read-only; used by callers to decide whether to
 * run the full reader on an element.
 */
export function looksLikeMathElement(input: unknown): boolean {
	if (!isDomElementValue(input)) return false;
	const element = input;
	const tag = element.tagName;
	if (tag === 'math' || tag === 'mjx-container') return true;
	if (tag === 'script') return (attr(element, 'type') ?? '').startsWith('math/');
	if (tag === 'img') return hasClass(element, 'latex');
	if (attr(element, 'data-mathml') !== undefined) return true;
	for (const name of ['data-math', 'data-latex', 'data-tex', 'data-katex'] as const) {
		if (attr(element, name) !== undefined) return true;
	}
	for (const token of classTokens(element)) {
		if (
			token === 'katex' ||
			token === 'MathJax' ||
			token.startsWith('MathJax_') ||
			token.startsWith('mwe-math-')
		) {
			return true;
		}
	}
	return false;
}
