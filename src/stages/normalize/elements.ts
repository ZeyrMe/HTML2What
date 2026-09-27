import { blockRules, type StandardizationRule } from './blocks';
import { headingRules } from './headings';
import { imageRules } from './images';
import { logDebug } from '../../utils';

// Element standardization rules
// Maps selectors to their target HTML element name
// The rule type and role-based block/list rules live in
// ./stages/normalize/blocks (RFC-6201 Story C normalize-stage migration).

const ELEMENT_STANDARDIZATION_RULES: StandardizationRule[] = [
	...headingRules,
	...imageRules,
	...blockRules
];

/**
 * RFC-6201 Story C — normalize-stage element standardization.
 *
 * `normalizeElements` (the element-standardization dispatch) migrated
 * verbatim from `src/standardize.ts` as
 * part of the normalize-stage boundary move. Behavior and DOM operations
 * are unchanged: rule iteration over `ELEMENT_STANDARDIZATION_RULES`,
 * step names (`se:` sub-profile keys included). The table-specific
 * branches (empty-table removal and single-column layout-table unwrap)
 * moved to the table boundary (`src/stages/normalize/tables.ts`,
 * `standardizeTables`) in an RFC-6201 batch. The `code > pre` nesting fix moved to the recover stage
 * (`src/stages/recover/code.ts`), the arXiv LaTeXML hidden-note removal
 * and reference-link unwrap moved to the footnote family
 * (`src/stages/recover/footnotes.ts`), and the media element standardization
 * branches (video player controls and the YouTube embed conversion) moved
 * to the media family (`src/stages/recover/media.ts`), all in RFC-6201
 * batches. The module-level `_debug`
 * replaced by an explicit `debug` parameter at the move. RFC-6201 Story C
 * later closed out the dispatch rule contract itself: the rule-existence
 * check is the candidate-collection walk (the legacy optional fast-check
 * guard and its helper were removed — no rule ever declared one), the
 * `element` metadata field that no consumer read was dropped, and
 * `transform` became a required rule member so a declared rule can never
 * silently no-op. Candidate collection (root-excluding pre-order snapshot),
 * per-rule transform order, and the fail-soft selector-error skip semantics
 * are the canonical stage contract of this dispatch; the rule transform
 * bodies were migrated to stage-local walks by earlier RFC-6201 batches.
 */
export function normalizeElements(
	element: Element,
	doc: Document,
	debug: boolean = false,
	subProfile?: Record<string, number>
): void {
	let processedCount = 0;
	const stepSE = subProfile
		? <T>(name: string, fn: () => T): T => {
			const t = performance.now();
			const r = fn();
			subProfile['se:' + name] = (subProfile['se:' + name] ?? 0) + Math.round(performance.now() - t);
			return r;
		}
		: <T>(_: string, fn: () => T): T => fn();

	// RFC-4402 Story C: the legacy math branches (raw-delimiter wrapping,
	// LaTeX image conversion, the math element rules and the LaTeXML
	// equation-table rewrite) moved to the unified `math.recover` handler,
	// which runs in the recover stage via `src/stages/recover/math.ts`.

	// RFC-4403 Story C: the legacy code branches (codeBlockRules transform,
	// wrapPreformattedCode, the `code > pre` nesting fix and the Verso merge)
	// moved to the unified `code.recover` handler, which runs in the recover
	// stage via `src/stages/recover/code.ts`.

	// Convert elements based on standardization rules. Rule discovery is a
	// root-excluding local walk (childNodes DFS in document order) using
	// `Element.matches`; the root element itself never matches, and selector
	// evaluation errors (e.g. `:has()` in engines without support) keep the
	// fail-soft skip-rule behavior. Matching elements are collected into a
	// pre-order snapshot before any transform runs, so replacements do not
	// disturb the walk. The existence check is this walk itself — there is
	// no separate fast-check pass, and every declared rule carries a
	// transform that runs over the collected snapshot in document order.
	ELEMENT_STANDARDIZATION_RULES.forEach(rule => {
		const selectorKey = rule.selector.substring(0, 30);
		stepSE(selectorKey, () => {
			let elements: Element[];
			try {
				elements = collectMatchingDescendants(element, rule.selector);
			} catch (e) {
				// Some selectors use :has() which isn't supported by jsdom/nwsapi.
				// Skip the rule gracefully in those environments.
				return;
			}
			elements.forEach(el => {
				const transformed = rule.transform(el, doc);
				el.replaceWith(transformed);
				processedCount++;
			});
		});
	});

	// RFC-6201: the arXiv LaTeXML equation-table collapse moved to the
	// recover stage (src/stages/recover/math.ts, `recoverMathFamily`), and
	// the LaTeXML hidden-note removal and reference-link unwrap moved to
	// the footnote family (src/stages/recover/footnotes.ts,
	// `recoverFootnoteFamily`), and the media element standardization
	// branches (video player controls, YouTube embed conversion) moved to
	// the media family (src/stages/recover/media.ts, `recoverMediaFamily`);
	// normalize must not re-own any of them.

	// RFC-6201 batch: the table-specific branches (empty-table removal and
	// the single-column layout-table unwrap) moved to the table boundary
	// (src/stages/normalize/tables.ts, `standardizeTables`); this module
	// must not re-own any table algorithm.

	logDebug(debug, 'Converted embedded elements:', processedCount);
}

/**
 * Pre-order (document order) DFS over a node's descendants, excluding the
 * node itself. Yields descendant elements only; text/comment nodes are
 * traversed trivially (no element children to consider).
 */
function* walkDescendantElements(node: Node): Generator<Element> {
	for (const child of Array.from(node.childNodes)) {
		if (child.nodeType === /* Node.ELEMENT_NODE */ 1) {
			const el = child as Element;
			yield el;
			yield* walkDescendantElements(el);
		}
	}
}

/**
 * Root-excluding snapshot of all descendants of `root` matching `selector`,
 * collected in document order before any transform runs. Selector
 * evaluation errors propagate to the caller.
 */
function collectMatchingDescendants(root: Element, selector: string): Element[] {
	const matched: Element[] = [];
	for (const el of walkDescendantElements(root)) {
		if (el.matches(selector)) matched.push(el);
	}
	return matched;
}
