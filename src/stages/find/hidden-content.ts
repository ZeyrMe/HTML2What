/**
 * RFC-6201 find-stage hidden-content family (migrated verbatim out of the
 * retired extraction-session runtime shell; the shell was deleted by
 * RFC-7201 Story C).
 *
 * Owns the hidden-content selector strategy that historically lived as the
 * session method `findLargestHiddenContentSelector` — moved verbatim: same
 * hidden-element selector (`HIDDEN_EXACT_SKIP_SELECTOR`), same math-class
 * exclusion, same `countWords`-based largest-candidate choice, same 30-word
 * minimum gate, same `getElementSelector` stringification. Story C replaces
 * the candidate scan itself with an explicit body-scoped, document-order,
 * root-excluding `childNodes` DFS + `Element.matches(selector)` instead of
 * a delegated selector-engine query, preserving selector semantics. The
 * only change is ownership and injection: the working document is an
 * explicit parameter instead of session state, so the hidden-selector
 * attempt policy (src/application/extract.ts) no longer depends on the
 * StageHost session surface for this strategy.
 *
 * Module constraints:
 * - Depends only on shared constants, the sibling locate-module selector
 *   builder, and the shared `countWords` utility; no session, orchestrator,
 *   extractor, or exporter imports.
 * - No host globals (`window`, `document`); the document is always injected.
 * - Returns `undefined` (fail-closed) when the body is absent, no candidate
 *   reaches the 30-word gate, or nothing qualifies at all.
 */

import { HIDDEN_EXACT_SKIP_SELECTOR } from '../../constants';
import { countWords } from '../../utils';
import { getElementSelector } from './locate';

/** Minimum word count a hidden candidate must reach to be worth a retry. */
export const HIDDEN_CONTENT_MIN_WORDS = 30;

/**
 * Collect hidden-content candidates in document order via an explicit
 * `childNodes` depth-first traversal, starting from (and excluding) the body
 * root — a body-scoped, root-excluding, document-order replacement for the
 * historical whole-body selector-engine scan: same selector semantics, same
 * document order, no dependency on the selector engine's own traversal
 * strategy.
 */
function collectHiddenCandidates(
	root: Element,
	selector: string,
	out: Element[]
): void {
	// LIFO stack seeded with the root's children in reverse document order so
	// that pops yield document order for a pre-order DFS.
	const stack: Element[] = [];
	const pushChildren = (parent: Element): void => {
		const children = Array.from(parent.childNodes);
		for (let i = children.length - 1; i >= 0; i--) {
			const node: Node | undefined = children[i];
			if (node && node.nodeType === 1) stack.push(node as Element);
		}
	};

	pushChildren(root);
	while (stack.length > 0) {
		const el = stack.pop();
		if (!el) continue;
		if (el.matches(selector)) out.push(el);
		// Matched elements are still traversed into: nested candidates count.
		pushChildren(el);
	}
}

/**
 * Find the largest hidden content subtree and return a CSS selector for it,
 * or `undefined` when no hidden candidate carries at least 30 words.
 *
 * Candidates are elements matched by the hidden-element selector (collected
 * via the explicit body-scoped `childNodes` DFS above), excluding any element
 * whose class attribute mentions `math`; the winner is the candidate with the
 * strict-greatest `countWords` text mass.
 */
export function findLargestHiddenContentSelector(doc: Document): string | undefined {
	const body = doc.body;
	if (!body) return undefined;

	const candidates: Element[] = [];
	collectHiddenCandidates(body, HIDDEN_EXACT_SKIP_SELECTOR, candidates);
	const eligible = candidates.filter((el) => {
		const className = el.getAttribute('class') || '';
		return !className.includes('math');
	});

	let best: Element | null = null;
	let bestWords = 0;
	for (const el of eligible) {
		const words = countWords(el.textContent || '');
		if (words > bestWords) {
			best = el;
			bestWords = words;
		}
	}

	if (!best || bestWords < HIDDEN_CONTENT_MIN_WORDS) return undefined;
	return getElementSelector(best, doc);
}
