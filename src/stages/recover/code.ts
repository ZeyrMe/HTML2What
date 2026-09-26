/**
 * RFC-4403 Story C — production wiring for the code family switch.
 *
 * Runs the unified `code.recover` handler (Story B) over the working
 * content subtree through the shared RFC-4201 `StandardDomAdapter` (the
 * same adapter the math recover pass uses — no concrete linkedom/JSDOM
 * import, no host globals, no exporter dependency). This replaces the
 * legacy code branches that used to live in the element-standardization dispatch (`normalizeElements`)
 * (`codeBlockRules` from `src/elements/code.ts`, `wrapPreformattedCode`,
 * the `code > pre` nesting fix and `mergeAdjacentVersoCodeBlocks`).
 *
 * Ordering contract (mirrors the handler's documented requirement): code
 * recovery runs in the `recover` stage, *before* hidden-element removal
 * and before class-based removals strip highlighter classes — that is when
 * the Story A evidence (language classes, gutter markers, caption chrome)
 * is still observable.
 *
 * After the handler pass, the recovered language evidence is mapped onto
 * the exporter-consumed `data-lang` attribute (plus the legacy
 * `language-*` class) of each canonical `<code>` child, so the frozen
 * markdown/HTML output shape of the legacy `codeBlockRules` transform is
 * preserved. Fence decisions stay in the exporter; this wiring only maps
 * marker attributes.
 *
 * Fail-closed: the handler is total and never throws; unrecoverable
 * candidates are kept in place, marked `fallback` and protected verbatim.
 * The handler's audit records (diagnostics/provenance) are consumed by the
 * Profile/diagnostics stages, not by the legacy DOM pipeline.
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
 * Pre-mutation document-order snapshot matching the legacy `code > pre`
 * selector: every descendant `<pre>` whose direct parent element is a
 * `<code>`. Root itself remains excluded, matching the legacy selector
 * semantics (the root is never its own child).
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
 * Ancestor probe replacing `el.closest('template')` for the template
 * guard: walks the local `parentElement` chain starting at the candidate
 * itself (matching `closest` self-inclusive semantics) and stops at the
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
 * Ancestor probe replacing `parent.closest('[data-defuddle-code]')` for the
 * protected-block guard: walks the local `parentElement` chain starting
 * strictly above the candidate (the parent itself is checked, matching the
 * original strict-parent semantics).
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
 * First descendant `<code>` element in document order, replacing
 * `pre.querySelector('code')` with a local `childNodes` walk that stops at
 * the first match. The `pre` root itself is never returned.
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
 * Run the Story C code recovery pass over `root`:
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

	// RFC-6201 batch: the legacy `code > pre` nesting fix migrated here from
	// normalize/elements.ts. Sites wrap `<pre>` in an outer `<code>` as a
	// highlight container; Turndown/inline-code semantics would treat the
	// outer `<code>` as inline code and collapse the block into a single
	// backtick span. Unwrap the outer `<code>` before candidate recovery so
	// the canonical handler rebuilds the `<pre>` as a block in its place.
	// Behavior is unchanged from the legacy normalize branch; idempotent
	// because the unwrapped `<pre>` no longer matches `code > pre`.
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
		// fallback-protected verbatim) — the handler is idempotent and
		// never owns a nested second block inside one candidate.
		// Strict-parent guard restored from the legacy expression
		// `candidate.parentElement?.closest('[data-defuddle-code]') !== null`:
		// when `parentElement` is null (a detached root candidate), the optional
		// chain yielded `undefined` and `undefined !== null` was `true`, so the
		// legacy guard *skipped* detached roots. Preserve that observable
		// behavior explicitly instead of letting `insideProtectedCode` include
		// the candidate itself (which would change self-vs-parent semantics).
		if (candidate.parentElement === null) continue;
		if (insideProtectedCode(candidate)) continue;

		const view = adapter.view(candidate);
		if (!codeRecoverHandler.applies(view, context)) continue;

		const result = codeRecoverHandler.run(view, context);
		if (result.changed) processedCount++;
	}

	// Exporter/Profile compatibility: the handler records language evidence
	// on the `data-defuddle-code-language` marker of the canonical `<pre>`;
	// the exporter and the normalize adapter consume `data-lang` (and the
	// legacy `language-*` class survives attribute stripping). Map one onto
	// the other here — the handler itself never guesses or invents fences.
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
