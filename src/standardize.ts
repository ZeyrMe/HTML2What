import { removePermalinkAnchors, removeTrailingHeadings, standardizeHeadingTitles } from './stages/normalize/headings';
import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './stages/normalize/cleanup';
import { removeEmptyLines, standardizeSpaces } from './stages/normalize/whitespace';
import { replaceCustomElements } from './stages/normalize/custom-elements';
import { unwrapLayoutTables } from './stages/normalize/tables';
import { convertDataAsSpans, convertBlockSpans, unwrapBareSpans, standardizeDropCaps } from './stages/normalize/spans';
import { stripUnwantedAttributes } from './stages/normalize/attributes';
import { resolveSvgColors } from './stages/normalize/svg';
import { flattenWrapperElements } from './stages/normalize/flatten';
import { logDebug } from './utils';
import { standardizeElements } from './stages/normalize/elements';

// Module-level debug flag, set by standardizeContent for child functions
let _debug = false;

// Element standardization rules
// Maps selectors to their target HTML element name
// The rule type and role-based block/list rules live in
// ./stages/normalize/blocks (RFC-6201 Story C normalize-stage migration).


/**
 * Cleanup pass for HTML built by a site extractor.
 *
 * Extractor output skips standardizeContent entirely (see _sanitizeExtractorHtml),
 * so without this it keeps everything the site put there: every `style`, `class`,
 * and `id` lifted along with the message body, plus the `<div><br></div>` spacers
 * rich-text composers emit for a paragraph break. A Gmail thread arrives as a stack
 * of divs each repeating the sender's font stack, every other one holding nothing
 * but a line break.
 *
 * This is the subset of standardizeContent's steps that applies to already-built
 * markup, in the same relative order. It lives here rather than at the call site so
 * that "which steps, and in what order" stays with the module that owns them.
 */
export function standardizeExtractorOutput(element: Element, debug: boolean = false): void {
	_debug = debug;

	stripUnwantedAttributes(element, debug, true);
	// standardizeContent likewise skips this in debug mode, to keep the structure
	// inspectable.
	if (!debug) removeEmptyElements(element, debug);
	stripExtraBrElements(element, debug);
}

export function standardizeContent(element: Element, metadata: { readonly title: string }, doc: Document, debug: boolean = false, subProfile?: Record<string, number>): void {
	_debug = debug;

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

		step('unwrapSpecialLinks', () => {
			// Unwrap links inside inline code — markdown can't render links in backtick code
			Array.from(element.querySelectorAll('code a')).forEach(unwrapElement);
			// Unwrap javascript: links — keep text, remove the link
			Array.from(element.querySelectorAll('a[href^="javascript:"]')).forEach(unwrapElement);
			// Restructure links that wrap block content containing a heading (e.g. article cards).
			// <a href="/x"><h2>Title</h2><p>desc</p></a>
			// → <h2><a href="/x">Title</a></h2><p>desc</p>
			// This produces valid HTML that any markdown converter handles correctly.
			Array.from(element.querySelectorAll('a')).forEach(link => {
				const href = link.getAttribute('href');
				if (!href || href.startsWith('#')) return;
				const heading = Array.from(link.children).find(
					c => /^H[1-6]$/.test(c.nodeName)
				) as Element | undefined;
				if (!heading) return;
				// Move the href into the heading by wrapping its children in a new <a>
				const innerLink = doc.createElement('a');
				innerLink.setAttribute('href', href);
				while (heading.firstChild) innerLink.appendChild(heading.firstChild);
				heading.appendChild(innerLink);
				// Unwrap the outer <a>, leaving the heading and siblings in place
				unwrapElement(link);
			});
			// Unwrap anchor links that wrap headings (e.g. clickable section headers)
			Array.from(element.querySelectorAll('a[href^="#"]')).forEach(link => {
				if (link.querySelector('h1, h2, h3, h4, h5, h6')) {
					unwrapElement(link);
				}
			});
		});

		step('removeObsoleteElements', () => element.querySelectorAll('object, embed, applet').forEach(el => el.remove()));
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
		logDebug(_debug, 'Debug mode: Skipping div flattening to preserve structure');
	}
}

// RFC-4403 Story C: `wrapPreformattedCode` (wrapping inline-styled
// white-space:pre <code> in <pre>) moved to the unified `code.recover`
// handler (`src/stages/recover/code.ts`); its `codeLooksBlockLevel` guard
// reads the same inline-style evidence.

// RFC-6201 Story C: `standardizeSpaces` and `removeEmptyLines` (with its
// private helpers) now live in ./stages/normalize/whitespace
// (normalize-stage boundary migration); the algorithm bodies are unchanged
// by the move, and debug is passed explicitly. Likewise `removeTrailingHeadings`
// now lives in ./stages/normalize/headings (debug passed explicitly) and
// `replaceCustomElements` now lives in ./stages/normalize/custom-elements
// (debug passed explicitly; boundary move, algorithm unchanged), and
// `unwrapLayoutTables` now lives in ./stages/normalize/tables (debug passed
// explicitly; boundary move, algorithm unchanged).
// `stripUnwantedAttributes` (with its helper `filterExtractorClasses`) now
// lives in ./stages/normalize/attributes (debug passed explicitly; boundary
// move, algorithm unchanged).

function unwrapElement(el: Element): void {
	while (el.firstChild) {
		el.parentNode?.insertBefore(el.firstChild, el);
	}
	el.remove();
}

// RFC-6201 Story C: `resolveSvgColors` and its SVG fallback helpers
// (`hasStyleProp`, `applySvgFallbackStyles`, `resolveTailwindClasses`) now
// live in ./stages/normalize/svg (normalize-stage boundary migration); the
// algorithm bodies are unchanged by the move, and no module-level debug
// state is involved.

// RFC-6201 Story C: `standardizeElements` (with its private
// `ELEMENT_STANDARDIZATION_RULES` composition) now lives in
// ./stages/normalize/elements (normalize-stage boundary migration); the
// algorithm body is unchanged by the move, and debug is passed explicitly.
// RFC-6201 Story C: `flattenWrapperElements` (with its private helpers
// `hasDirectInlineContent`, `shouldPreserveElement`, `isWrapperElement`,
// `processElement`, `processTopLevelElements`, `processRemainingElements`,
// and `finalCleanup`) now lives in ./stages/normalize/flatten
// (normalize-stage boundary migration); the algorithm body, DOM operations,
// processing order, and Date.now timing semantics are unchanged by the move,
// and debug is passed explicitly. No compatibility alias is kept here.
