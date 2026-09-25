/**
 * RFC-6201 Story D — normalize-stage orchestration pipeline.
 *
 * This module owns the two legacy `standardize.ts` orchestration functions,
 * moved here verbatim when the legacy standardize orchestration shell was
 * deleted (same steps, same order, same debug/profile semantics, same
 * output; the module-level implicit debug flag was removed and the explicit
 * `debug` parameter is now the only debug state). No compatibility alias
 * remains for the old names or the old file.
 *
 * Module constraints: the pipeline depends only inward — on its sibling
 * normalize-stage modules and `src/utils` — and never imports anything
 * outside the normalize-stage boundary. The algorithm bodies are still the
 * legacy ones and remain a later replacement item under RFC-6201; only the
 * orchestration ownership moved.
 */

import { removePermalinkAnchors, removeTrailingHeadings, standardizeHeadingTitles } from './headings';
import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './cleanup';
import { removeEmptyLines, standardizeSpaces } from './whitespace';
import { replaceCustomElements } from './custom-elements';
import { unwrapLayoutTables, standardizeTables } from './tables';
import { convertDataAsSpans, convertBlockSpans, unwrapBareSpans, standardizeDropCaps } from './spans';
import { stripUnwantedAttributes } from './attributes';
import { resolveSvgColors } from './svg';
import { flattenWrapperElements } from './flatten';
import { removeObsoleteElements } from './obsolete-elements';
import { unwrapSpecialLinks } from './links';
import { logDebug } from '../../utils';
import { standardizeElements } from './elements';

export function normalizeContent(element: Element, metadata: { readonly title: string }, doc: Document, debug: boolean = false, subProfile?: Record<string, number>): void {
	const step = subProfile
		? <T>(name: string, fn: () => T): T => {
			const t = performance.now();
			const r = fn();
			subProfile[name] = (subProfile[name] ?? 0) + Math.round(performance.now() - t);
			return r;
		}
		: <T>(_: string, fn: () => T): T => fn();

	step('standardizeDropCaps', () => standardizeDropCaps(element, debug));
	step('standardizeSpaces', () => standardizeSpaces(element));
	step('removeHtmlComments', () => removeHtmlComments(element, debug));
	step('standardizeHeadings', () => standardizeHeadingTitles(element, metadata.title, doc));
	step('standardizeElements', () => standardizeElements(element, doc, debug, subProfile));
	// RFC-6201 batch: the legacy table branches (empty-table removal,
	// single-column layout-table unwrap) moved out of the
	// `standardizeElements` body into the table boundary; they still run
	// at the same relative point — after the element rules and before
	// resolveSvgColors. The later `unwrapLayoutTables` step below is a
	// distinct, later unwrap and is preserved unchanged.
	step('standardizeTables', () => standardizeTables(element, doc, debug));
	step('resolveSvgColors', () => resolveSvgColors(element, doc));

	if (!debug) {
		step('replaceCustomElements', () => replaceCustomElements(element, doc, debug));
		step('convertDataAsSpans', () => convertDataAsSpans(element, doc, debug));
		step('convertBlockSpans', () => convertBlockSpans(element, doc, debug));
		step('unwrapLayoutTables', () => unwrapLayoutTables(element, debug));
		step('flattenWrapperElements[1]', () => flattenWrapperElements(element, doc, debug));
		step('removePermalinkAnchors', () => removePermalinkAnchors(element));
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('unwrapBareSpans', () => unwrapBareSpans(element, debug));

		step('unwrapSpecialLinks', () => unwrapSpecialLinks(element, doc));

		step('removeObsoleteElements', () => removeObsoleteElements(element));
		step('removeEmptyElements', () => removeEmptyElements(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('removeOrphanedDividers[1]', () => removeOrphanedDividers(element));
		step('flattenWrapperElements[2]', () => flattenWrapperElements(element, doc, debug));
		step('removeOrphanedDividers[2]', () => removeOrphanedDividers(element));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		step('removeEmptyLines', () => removeEmptyLines(element, doc, debug));
	} else {
		step('stripUnwantedAttributes', () => stripUnwantedAttributes(element, debug));
		step('removeTrailingHeadings', () => removeTrailingHeadings(element, debug));
		step('stripExtraBrElements', () => stripExtraBrElements(element, debug));
		logDebug(debug, 'Debug mode: Skipping div flattening to preserve structure');
	}
}
