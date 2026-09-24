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
 * `standardizeElements` migrated verbatim from `src/standardize.ts` as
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
 * flag was replaced by an explicit `debug` parameter at the move; the
 * algorithm itself is unchanged in this move; replacing it is left for
 * later RFC-6201 work.
 */
export function standardizeElements(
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

	// Convert elements based on standardization rules
	ELEMENT_STANDARDIZATION_RULES.forEach(rule => {
		const selectorKey = rule.selector.substring(0, 30);
		stepSE(selectorKey, () => {
			if (rule.fastCheck && !element.querySelector(rule.fastCheck)) return;
			let elements: NodeListOf<Element>;
			try {
				elements = element.querySelectorAll(rule.selector);
			} catch (e) {
				// Some selectors use :has() which isn't supported by jsdom/nwsapi.
				// Skip the rule gracefully in those environments.
				return;
			}
			elements.forEach(el => {
				if (rule.transform) {
					// If there's a transform function, use it to create the new element
					const transformed = rule.transform(el, doc);
					el.replaceWith(transformed);
					processedCount++;
				}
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
