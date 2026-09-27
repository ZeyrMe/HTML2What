/**
 * RFC-6201 — canonical stage-native raw LaTeX delimiter wrapping for the
 * `recover` stage (Store C). Contract:
 *
 * - The MathJax/KaTeX gate scans the whole document, because a detached
 *   working root can still be activated by a library script living anywhere
 *   in the surrounding document.
 * - The rendered-math fast check is a root-scoped descendant scan (the root
 *   itself is never tested, matching `querySelector` semantics) driven by
 *   `localName`/attribute checks, never by document-wide CSS selectors.
 *
 * Scan text nodes inside the working subtree for raw LaTeX delimiters
 * (`$...$`, `$$...$$`, `\(…\)`, `[…\]`) and wrap each match in a
 * `<math data-latex>` element so the `math.recover` handler can process
 * it. Only runs when a MathJax or KaTeX script tag is present in the
 * document, to avoid false positives on pages that use `$` for currency.
 */

import { isTextNode, isElement } from '../../utils';

/**
 * Check whether the document includes a MathJax or KaTeX library script.
 * This is used as a gate so we only scan for raw `$`-delimited LaTeX on
 * pages that are known to use a math rendering library.
 */
function hasMathLibrary(doc: Document): boolean {
	function collectScripts(node: Node, out: HTMLScriptElement[]): void {
		const children = Array.from(node.childNodes);
		for (const child of children) {
			if (isElement(child)) {
				if (child.localName === 'script') {
					out.push(child as HTMLScriptElement);
				}
				collectScripts(child, out);
			}
		}
	}

	// The whole document must be scanned — a detached working root can
	// still be legitimately activated by a library script living anywhere
	// in the surrounding document. Traversal is a pre-order
	// childNodes-indexed DFS (Document, Element, DocumentFragment alike),
	// equivalent to the former enumeration of every script in the document.
	const scripts: HTMLScriptElement[] = [];
	collectScripts(doc, scripts);

	// Pass 1 — `script[src]`: attribute presence only; the value must
	// case-insensitively contain `mathjax` or `katex`.
	for (const s of scripts) {
		if (!s.hasAttribute('src')) continue;
		const src = (s.getAttribute('src') || '').toLowerCase();
		if (src.includes('mathjax') || src.includes('katex')) return true;
	}
	// Pass 2 — scripts without a `src` attribute: MathJax config objects
	// or katex references in their text content.
	for (const s of scripts) {
		if (s.hasAttribute('src')) continue;
		const text = s.textContent || '';
		if (/MathJax\s*[.=]/.test(text) || /katex/i.test(text)) return true;
	}
	return false;
}

/**
 * Detached or protected roots are respected by construction: template
 * content lives in a separate `content` fragment that this element-scoped
 * walk never enters, and verbatim containers are skipped by tag.
 *
 * The selector set contains only tag names, exact class-token matches,
 * attribute-presence checks, and one attribute-prefix check
 * (`script[type^="math/"]`), all case-sensitive — nothing that depends on
 * document-wide CSS semantics, so a local pre-order traversal is exactly
 * equivalent, including for a detached working root. Descendants only:
 * like `querySelector`, the root element itself is not tested. Short-
 * circuits on the first match in document order. The marker set must stay
 * in sync with the math family's `applies` selectors in `src/handlers/math/`.
 */
function containsMathFastCheckElement(root: Element): boolean {
	// Tag matching: JSDOM reports MathML `tagName` in mixed case (`math`)
	// while linkedom uppercases it (`MATH`), so comparisons use `localName`
	// (lowercase in both DOMs) to stay selector-equivalent.
	const visit = (el: Element): boolean => {
		for (let child = el.firstElementChild; child; child = child.nextElementSibling) {
			const tag = child.localName || child.tagName.toLowerCase();
			if (
				tag === 'math' ||
				tag === 'mjx-container' ||
				child.hasAttribute('data-math') ||
				child.hasAttribute('data-latex') ||
				child.classList.contains('MathJax') ||
				child.classList.contains('katex') ||
				(tag === 'img' && child.classList.contains('latex')) ||
				(tag === 'script' && (child.getAttribute('type') ?? '').startsWith('math/'))
			) {
				return true;
			}
			if (visit(child)) return true;
		}
		return false;
	};
	return visit(root);
}

// Combined regex for LaTeX delimiters. Ordered so longer/greedier
// delimiters match first: $$…$$, \[…\], $…$, \(…\).
const LATEX_DELIM_RE =
	/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^\s$][^$]*[^\s$]|[^\s$])\$|\\\(([\s\S]+?)\\\)/g;

const LATEX_CMD_RE = /\\[a-zA-Z]/;
const LATEX_STRUCT_RE = /[_^{}]/;

function containsLatexCommand(s: string): boolean {
	return LATEX_CMD_RE.test(s) || LATEX_STRUCT_RE.test(s);
}

// Protected/verbatim containers whose text is never raw LaTeX. Matched
// via `localName` (lowercased): SVG/MathML foreign elements keep a
// lowercase `tagName` in JSDOM, so an uppercase-only check would let them
// slip through; `template` content is protected, and linkedom exposes it
// via `childNodes`, so it must be skipped explicitly rather than relying
// on a separate content fragment.
const RAW_LATEX_SKIP_TAGS = new Set([
	'pre',
	'code',
	'script',
	'style',
	'math',
	'svg',
	'textarea',
	'template',
]);

type LatexPart = string | { latex: string; isBlock: boolean };

export function wrapRawLatexDelimiters(element: Element, doc: Document): void {
	if (!hasMathLibrary(doc)) return;

	// Skip if the page already has rendered math elements — the normal
	// math pipeline will handle those.
	if (containsMathFastCheckElement(element)) return;

	const textNodes: Text[] = [];

	function walk(node: Node): void {
		if (isElement(node)) {
			const tag = (node.localName || node.tagName).toLowerCase();
			if (RAW_LATEX_SKIP_TAGS.has(tag)) return;
		}
		if (isTextNode(node)) {
			textNodes.push(node);
		} else {
			for (let child = node.firstChild; child; child = child.nextSibling) {
				walk(child);
			}
		}
	}
	walk(element);

	for (const textNode of textNodes) {
		const text = textNode.textContent || '';
		if (!text.includes('$') && !text.includes('\\(') && !text.includes('\\[')) continue;

		// First pass: collect all valid LaTeX matches (block display TBD)
		const parts: LatexPart[] = [];
		let lastIndex = 0;
		let hasBlockMath = false;

		LATEX_DELIM_RE.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = LATEX_DELIM_RE.exec(text)) !== null) {
			// Groups: 1=$$…$$, 2=\[…\], 3=$…$, 4=\(…\)
			const blockContent = match[1] ?? match[2];
			const inlineContent = match[3] ?? match[4];
			const isBlock = blockContent !== undefined;
			const rawLatex = blockContent ?? inlineContent;
			if (rawLatex === undefined) continue;
			const latex = rawLatex.trim();
			// Backslash delimiters (\[…\], \(…\)) are unambiguous math markers.
			// Dollar delimiters need the heuristic to avoid matching currency.
			const isBackslashDelim = match[2] !== undefined || match[4] !== undefined;
			if (!isBackslashDelim && !containsLatexCommand(latex)) continue;

			if (lastIndex < match.index) {
				parts.push(text.slice(lastIndex, match.index));
			}
			if (isBlock) hasBlockMath = true;
			parts.push({ latex, isBlock });
			lastIndex = match.index + match[0].length;
		}

		if (parts.length === 0) continue;
		if (lastIndex < text.length) {
			parts.push(text.slice(lastIndex));
		}

		// Determine if $$...$$ should be forced inline: block only when
		// the text node is the sole content of its parent paragraph.
		if (hasBlockMath) {
			const hasSurroundingText = parts.some(p => typeof p === 'string' && p.trim().length > 0);
			const parent = textNode.parentElement;
			const parentHasOtherContent = parent
				? Array.from(parent.childNodes).some(
						n =>
							n !== textNode &&
							((isTextNode(n) && (n.textContent || '').trim().length > 0) || isElement(n))
					)
				: false;

			if (hasSurroundingText || parentHasOtherContent) {
				for (const part of parts) {
					if (typeof part !== 'string') part.isBlock = false;
				}
			}
		}

		const frag = doc.createDocumentFragment();
		for (const part of parts) {
			if (typeof part === 'string') {
				frag.appendChild(doc.createTextNode(part));
			} else {
				const mathEl = doc.createElement('math');
				mathEl.setAttribute('xmlns', 'http://www.w3.org/1998/Math/MathML');
				mathEl.setAttribute('display', part.isBlock ? 'block' : 'inline');
				mathEl.setAttribute('data-latex', part.latex);
				mathEl.textContent = part.latex;
				frag.appendChild(mathEl);
			}
		}
		textNode.replaceWith(frag);
	}
}
