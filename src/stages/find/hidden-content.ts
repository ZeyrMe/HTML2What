/**
 * RFC-6201 find-stage hidden-content family (migrated from the extraction
 * session, src/application/extraction-session.ts).
 *
 * Owns the hidden-content selector strategy that historically lived as the
 * session method `findLargestHiddenContentSelector` — moved verbatim: same
 * hidden-element candidate scan (`HIDDEN_EXACT_SKIP_SELECTOR`), same
 * math-class exclusion, same `countWords`-based largest-candidate choice,
 * same 30-word minimum gate, same `getElementSelector` stringification. The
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
 * Find the largest hidden content subtree and return a CSS selector for it,
 * or `undefined` when no hidden candidate carries at least 30 words.
 *
 * Candidates are elements matched by the hidden-element selector, excluding
 * any element whose class attribute mentions `math`; the winner is the
 * candidate with the strict-greatest `countWords` text mass.
 */
export function findLargestHiddenContentSelector(doc: Document): string | undefined {
	const body = doc.body;
	if (!body) return undefined;

	const candidates = Array.from(body.querySelectorAll(HIDDEN_EXACT_SKIP_SELECTOR)).filter((el) => {
		const className = el.getAttribute('class') || '';
		return !className.includes('math');
	});

	let best: Element | null = null;
	let bestWords = 0;
	for (const el of candidates) {
		const words = countWords(el.textContent || '');
		if (words > bestWords) {
			best = el;
			bestWords = words;
		}
	}

	if (!best || bestWords < HIDDEN_CONTENT_MIN_WORDS) return undefined;
	return getElementSelector(best, doc);
}
