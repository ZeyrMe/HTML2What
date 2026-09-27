/**
 * Recover-stage pass for the code family.
 *
 * Runs the unified `code.recover` handler over the working content subtree
 * through the shared RFC-4201 `StandardDomAdapter` (no concrete
 * linkedom/JSDOM import, no host globals, no exporter dependency).
 *
 * Ordering contract: code recovery runs in the `recover` stage, *before*
 * hidden-element removal and before class-based removals strip highlighter
 * classes — that is when the recoverable evidence (language classes, gutter
 * markers, caption chrome) is still observable.
 *
 * After the handler pass, recovered language evidence is mapped onto the
 * exporter-consumed `data-lang` attribute (plus the compatibility
 * `language-*` class) of each canonical `<code>` child. Fence decisions stay
 * in the exporter; this pass only maps marker attributes.
 *
 * Fail-closed: the handler is total and never throws; unrecoverable
 * candidates are kept in place, marked `fallback` and protected verbatim.
 */

import type { HandlerContext } from '../../handlers/contracts';
import { codeRecoverHandler } from '../../handlers/code/recover-handler';
import { StandardDomAdapter } from './standard-dom-adapter';

/**
 * Document-order snapshot of every descendant element of `root` (root
 * itself excluded), collected by local `childNodes` recursion instead of
 * a whole-tree `querySelectorAll('*')` scan. Order matches `querySelectorAll`.
 */
function descendantElements(root: Element): Element[] {
	const out: Element[] = [];
	const visit = (parent: Element): void => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType === 1 /* ELEMENT_NODE */) {
				const el = child as Element;
				out.push(el);
				visit(el);
			}
		}
	};
	visit(root);
	return out;
}

/**
 * Pre-mutation document-order snapshot of every descendant `<pre>` whose
 * direct parent element is a `<code>` (the `code > pre` shape sites emit as
 * a highlight container). Root itself remains excluded: the root is never
 * its own child, so a root `<pre>` is never unwrapped from a nonexistent
 * parent.
 */
function nestedPreElements(root: Element): Element[] {
	const out: Element[] = [];
	const visit = (parent: Element): void => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType === 1 /* ELEMENT_NODE */) {
				const el = child as Element;
				if (el.tagName === 'PRE' && parent.tagName === 'CODE') {
					out.push(el);
				}
				visit(el);
			}
		}
	};
	visit(root);
	return out;
}

/**
 * Ancestor probe for the template guard: walks the local `parentElement`
 * chain starting at the candidate itself (self-inclusive) and stops at the
 * first detached parent. Bound: the chain length is the tree depth.
 */
function withinTemplate(el: Element): boolean {
	let current: Element | null = el;
	while (current !== null) {
		if (current.tagName === 'TEMPLATE') return true;
		current = current.parentElement;
	}
	return false;
}

/**
 * Ancestor probe for the protected-block guard: walks the local
 * `parentElement` chain starting strictly above the candidate — only
 * ancestors count as protected owners, the candidate itself does not.
 */
function insideProtectedCode(el: Element): boolean {
	let current = el.parentElement;
	while (current !== null) {
		if (current.hasAttribute('data-defuddle-code')) return true;
		current = current.parentElement;
	}
	return false;
}

/**
 * First descendant `<code>` element in document order, found with a local
 * `childNodes` walk that stops at the first match. The `pre` root itself is
 * never returned.
 */
function firstDescendantCode(pre: Element): Element | null {
	const visit = (parent: Element): Element | null => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;
			const el = child as Element;
			if (el.tagName === 'CODE') return el;
			const nested = visit(el);
			if (nested !== null) return nested;
		}
		return null;
	};
	return visit(pre);
}

/** Result of one code recovery pass over the working subtree. */
export interface CodeRecoveryStats {
	/** Candidates the handler reported as applied. */
	readonly processedCount: number;
}

/**
 * Run the code recovery pass over `root`:
 *
 * 1. walk the subtree in document order and hand every element that
 *    `applies` to the unified `code.recover` handler;
 * 2. skip elements that earlier candidate runs already detached or folded
 *    into a recovered block, and skip `template` subtrees the handler
 *    never owns;
 * 3. map recovered language evidence onto the exporter-consumed
 *    `data-lang` attribute of each canonical recovered `<code>` child.
 *
 * Mutations happen in place on the working clone; nothing is returned
 * except counters for profiling/debug.
 */
export function recoverCodeFamily(root: Element, doc: Document): CodeRecoveryStats {
	const adapter = new StandardDomAdapter(doc);
	const context: HandlerContext = { adapter, params: {}, sourceUrl: null };

	// `code > pre` repair: sites wrap `<pre>` in an outer `<code>` as a
	// highlight container; inline-code semantics would treat the outer
	// `<code>` as inline code and collapse the block into a single backtick
	// span. Unwrap the outer `<code>` before candidate recovery so the
	// canonical handler rebuilds the `<pre>` as a block in its place.
	// Idempotent: the unwrapped `<pre>` no longer matches `code > pre`.
	nestedPreElements(root).forEach(pre => {
		const outerCode = pre.parentElement;
		if (!outerCode || outerCode.tagName !== 'CODE') return;
		outerCode.replaceWith(pre);
	});

	// The walk is seeded with the root itself: a working-content root that is
	// itself a code candidate (e.g. a content element that *is* the sole code
	// block) must be handed to the handler too.
	const candidates: Element[] = [root, ...descendantElements(root)];
	let processedCount = 0;

	for (const candidate of candidates) {
		// Skip nodes detached (with their whole subtree) by an earlier
		// candidate recovery — they are gone from the document.
		if (!root.contains(candidate)) continue;
		// Never recover code inside template subtrees.
		if (withinTemplate(candidate)) continue;
		// Skip elements already inside a processed code block (recovered or
		// fallback-protected verbatim) — the handler is idempotent and never
		// owns a nested second block inside one candidate. Detached root
		// candidates (no `parentElement`) are skipped as well: recovery never
		// claims an ownerless subtree.
		if (candidate.parentElement === null) continue;
		if (insideProtectedCode(candidate)) continue;

		const view = adapter.view(candidate);
		if (!codeRecoverHandler.applies(view, context)) continue;

		const result = codeRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	// The handler records language evidence on the
	// `data-defuddle-code-language` marker of the canonical `<pre>`; the
	// exporter and the normalize adapter consume `data-lang` (and the
	// compatibility `language-*` class survives attribute stripping). Map one
	// onto the other here — the handler itself never guesses or invents
	// fences, and existing values are never overwritten.
	const recovered = descendantElements(root).filter(
		el =>
			el.tagName === 'PRE' &&
			el.getAttribute('data-defuddle-code-language') !== null
	);
	for (const pre of recovered) {
		if (!root.contains(pre)) continue;
		const language = pre.getAttribute('data-defuddle-code-language');
		if (language === null || language === '') continue;
		const code = firstDescendantCode(pre);
		if (code === null) continue;
		if (code.getAttribute('data-lang') === null) code.setAttribute('data-lang', language);
		if (code.getAttribute('class') === null) code.setAttribute('class', `language-${language}`);
	}

	return { processedCount };
}
