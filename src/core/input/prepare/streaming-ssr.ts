/**
 * RFC-2103 Story C — streaming SSR preparation pass.
 *
 * Resolves React streaming SSR suspense boundaries in the working document.
 * React's streaming SSR places resolved content in hidden divs (`id="S:0"`)
 * behind template placeholders (`id="B:0"`) and relies on inline
 * `$RC("B:0","S:0")` scripts to swap them once the stream completes. Scripts
 * are never executed here, so the swap is performed manually: the fallback
 * content between the placeholder and its `<!--/$-->` close marker is
 * dropped, the hidden div's children are inserted at the placeholder
 * position, and both scaffolding elements are removed.
 *
 * The pass is idempotent: the `$RC` scripts stay in the tree after the swap,
 * so the closure remembers every working document it has already resolved
 * (a `WeakSet`) and a re-run on the same tree returns immediately instead of
 * re-matching swap pairs against the mutated DOM.
 *
 * Module constraints:
 * - No concrete DOM imports (no linkedom/JSDOM) and no host globals
 *   (`window`, `document`, `DOMParser`); the document is always the injected
 *   parameter.
 * - No global or module-level mutable state; each pass instance is
 *   self-contained.
 */

import type { PreparationPass } from './runner';

/** Matches `$RC("B:<digits>","S:<digits>")` calls in inline scripts. */
const RC_PATTERN = /\$RC\("(B:\d+)","(S:\d+)"\)/g;

/** One suspense-boundary swap parsed from an inline `$RC` script. */
interface SuspenseSwap {
	readonly templateId: string;
	readonly contentId: string;
}

/**
 * Create the streaming SSR preparation pass.
 *
 * Runs after shadow DOM flattening (order 20) so the swap operates on the
 * fully hoisted light-DOM tree.
 */
export function createStreamingSsrPass(): PreparationPass {
	// Working documents already resolved by this pass. Re-runs must not
	// re-match $RC swap pairs: the scripts survive the swap, and matching
	// them against post-swap element ids would be wasted (or, on partially
	// malformed documents, repeated) work.
	const resolvedDocuments = new WeakSet<Document>();

	return Object.freeze({
		id: 'streaming-ssr',
		order: 20,
		idempotent: true,
		run: (working: Document): void => {
			if (resolvedDocuments.has(working)) return;
			resolvedDocuments.add(working);
			resolveStreamedBoundaries(working);
		}
	});
}

/**
 * Perform every `$RC` swap whose placeholder and hidden content element both
 * exist. Malformed boundaries (missing marker, missing element, detached
 * placeholder) are skipped without aborting the remaining swaps.
 */
function resolveStreamedBoundaries(doc: Document): void {
	const swaps = collectSwaps(doc);
	if (swaps.length === 0) return;

	for (const { templateId, contentId } of swaps) {
		const template = doc.getElementById(templateId);
		const content = doc.getElementById(contentId);
		if (!template || !content) continue;

		const parent = template.parentNode;
		if (!parent) continue;

		// Remove the fallback/skeleton content after the template
		// until the <!--/$--> comment marker
		let next = template.nextSibling;
		let foundMarker = false;
		while (next) {
			const following = next.nextSibling;
			if (next.nodeType === 8 && next.nodeValue === '/$') {
				next.remove();
				foundMarker = true;
				break;
			}
			next.remove();
			next = following;
		}

		// Skip swap if marker wasn't found — malformed streaming output
		if (!foundMarker) continue;

		// Insert content children before the template position
		while (content.firstChild) {
			parent.insertBefore(content.firstChild, template);
		}

		// Clean up the template and hidden div
		template.remove();
		content.remove();
	}
}

/** Parse every `$RC("B:X","S:X")` call from inline scripts, in document order. */
function collectSwaps(doc: Document): SuspenseSwap[] {
	const swaps: SuspenseSwap[] = [];

	for (const script of doc.querySelectorAll('script')) {
		const text = script.textContent || '';
		if (!text.includes('$RC(')) continue;

		RC_PATTERN.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = RC_PATTERN.exec(text)) !== null) {
			const templateId = match[1];
			const contentId = match[2];
			if (templateId && contentId) swaps.push({ templateId, contentId });
		}
	}

	return swaps;
}
