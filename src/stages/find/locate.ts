/**
 * RFC-6201 find-stage location family (migrated verbatim out of the retired
 * extraction-session runtime shell; the shell was deleted by RFC-7201
 * Story C).
 *
 * Owns the four find-family helpers that historically lived as session
 * methods — `findMainContent`, `findTableBasedContent`,
 * `findContentByScoring`, `getElementSelector` — moved verbatim: same
 * candidate scoring, same table-layout detection, same block-element
 * fallback, same selector stringification. The only change is ownership and
 * injection: the DOM-facing inputs (working document, debug/log ports,
 * selector boundary document) are explicit parameters instead of session
 * state, so the find stage (now the canonical find stage module) no longer depends on the
 * StageHost session surface for location.
 *
 * Module constraints:
 * - Depends only on shared constants, the find-owned candidate scoring
 *   module (./scoring), and DOM utility helpers; no session,
 *   orchestrator, extractor, exporter, or other stage imports.
 * - No host globals (`window`, `document`); every document is injected.
 */

import {
	BLOCK_ELEMENTS_SET,
	ENTRY_POINT_ELEMENTS
} from '../../constants';
import { findBestElement, scoreElement } from './scoring';
import { countWords, getComputedStyle, normalizeText } from '../../utils';
import { getClassName } from '../../utils/dom';

// CSS-special characters that make class names invalid in selectors (Tailwind utilities like sm:pt-[131px])
const UNSAFE_CSS_CLASS_RE = /[:\[\]()#>~+,]/;

/** Injected find-stage ports: debug gate and structured log sink. */
export interface FindStageOptions {
	/** Whether debug logging is enabled (mirrors `session.debug`). */
	readonly debug: boolean;
	/** Structured log sink (mirrors `session._log`). */
	readonly log: (...args: unknown[]) => void;
}

/**
 * Locate the main content element: score every entry-point candidate,
 * fall back to table-based detection or block-element scoring. Returns
 * `null` when nothing qualifies — the pipeline then takes the sanitized
 * body fallback (fail-closed, no guessed root).
 */
export function findMainContent(doc: Document, options: FindStageOptions): Element | null {
	const elements = walkElements(doc);
	const pageTitle = normalizeText(elements.find(element => element.tagName === 'TITLE')?.textContent || '');
	const titleHeadings = pageTitle ? elements.filter(element => {
		if (element.tagName !== 'H1' && element.tagName !== 'H2') return false;
		if (walkElements(element).some(child => child.tagName === 'A') ||
			element.closest('a, nav, aside, [role="navigation"], [hidden], [aria-hidden="true"]')) return false;
		const heading = normalizeText(element.textContent || '');
		return heading !== '' && (pageTitle === heading || pageTitle.startsWith(`${heading} - `) || pageTitle.startsWith(`${heading} | `));
	}) : [];
	// A unique title owns its nearest article/main region. Linked card titles
	// and ambiguous repeated headings provide no ownership evidence.
	let titleRegion: Element | undefined;
	const titleHeading = titleHeadings.length === 1 ? titleHeadings[0] : undefined;
	if (titleHeading) {
		for (let parent = titleHeading.parentElement; parent; parent = parent.parentElement) {
			if (['ARTICLE', 'MAIN'].includes(parent.tagName) || ['article', 'main'].includes(parent.getAttribute('role') || '')) {
				if ((parent.textContent || '').trim() !== titleHeading.textContent?.trim()) titleRegion = parent;
				break;
			}
		}
	}
	// Find all potential content containers
	const candidates: { element: Element; score: number; selectorIndex: number; inTitleRegion: boolean }[] = [];

	ENTRY_POINT_ELEMENTS.forEach((selector, index) => {
		// Root-scoped local walk instead of a whole-document selector-engine
		// scan: filter the same candidate set with Element.matches so the
		// CSS selector semantics and document order are unchanged.
		for (const element of elements) {
			if (!element.matches(selector)) continue;
			// Base score from selector priority (earlier = higher)
			let score = (ENTRY_POINT_ELEMENTS.length - index) * 40;

			// Add score based on content analysis
			score += scoreElement(element);

			candidates.push({ element, score, selectorIndex: index, inTitleRegion: titleRegion?.contains(element) ?? false });
		}
	});

	if (candidates.length === 0) {
		// Fall back to scoring block elements
		return findContentByScoring(doc);
	}

	// Sort by score descending
	candidates.sort((a, b) => Number(b.inTitleRegion) - Number(a.inTitleRegion) || b.score - a.score);

	if (options.debug) {
		options.log('Content candidates:', candidates.map(c => ({
			element: c.element.tagName,
			selector: getElementSelector(c.element, doc),
			score: c.score,
			inTitleRegion: c.inTitleRegion
		})));
	}

	// If we only matched body, try table-based detection
	const top = candidates[0];
	if (!top) return findContentByScoring(doc);
	if (candidates.length === 1 && top.element.tagName.toLowerCase() === 'body') {
		const tableContent = findTableBasedContent(doc);
		if (tableContent) {
			return tableContent;
		}
	}

	// If the top candidate contains a child candidate that matched a
	// higher-priority selector, prefer the most specific (deepest) child.
	// This prevents e.g. <main> from winning over a contained <article>
	// just because sibling noise inflates the parent's content score.
	// Only prefer the child if it has meaningful content (>50 words),
	// otherwise it may be an empty card element (e.g. related article cards).
	// Skip this when the parent contains multiple children matching the
	// same selector — that indicates a listing/portfolio page where the
	// parent is the real content container.
	let best = top;
	for (let i = 1; i < candidates.length; i++) {
		const child = candidates[i];
		if (!child) continue;
		const childWords = countWords(child.element.textContent || '');
		if (child.selectorIndex < best.selectorIndex && best.element.contains(child.element) && childWords > 50) {
			// Count how many candidates share this selector index inside
			// the top element. Use top (not best) as the stable reference
			// so the check isn't affected by earlier iterations.
			let siblingsAtIndex = 0;
			for (const c of candidates) {
				if (c.selectorIndex === child.selectorIndex && top.element.contains(c.element)) {
					if (++siblingsAtIndex > 1) break;
				}
			}
			if (siblingsAtIndex > 1) {
				// Multiple articles/cards inside the parent — it's a listing page
				continue;
			}
			best = child;
		}
	}
	if (best !== top) {
		return best.element;
	}
	if (top.element.tagName === 'BODY') {
		// Older pages put prose directly in a layout div without paragraphs
		// or article markers. Link-heavy navigation can inflate BODY's score.
		const bareProse = walkElements(doc).filter(element => {
			if (!['DIV', 'SECTION', 'ARTICLE', 'MAIN'].includes(element.tagName)) return false;
			for (let parent: Element | null = element; parent; parent = parent.parentElement) {
				if (['NAV', 'HEADER', 'FOOTER', 'ASIDE'].includes(parent.tagName) ||
					parent.getAttribute('role') === 'navigation' || parent.hasAttribute('hidden') ||
					parent.getAttribute('aria-hidden') === 'true') return false;
			}
			const directText = Array.from(element.childNodes)
				.filter(node => node.nodeType === 3).map(node => node.nodeValue ?? '').join(' ');
			return countWords(directText) > 50 && /[.!?。！？]/.test(directText);
		});
		const focused = findBestElement(bareProse);
		// Independent prose branches may be a listing or a multi-part page.
		// Do not discard them by choosing one isolated block.
		if (focused && bareProse.every(element => element.contains(focused) || focused.contains(element)) &&
			!walkElements(doc).some(element => element.tagName === 'P' && !focused.contains(element) &&
				countWords(element.textContent || '') > 50)) return focused;
	}

	return top.element;
}

function findTableBasedContent(doc: Document): Element | null {
	// Root-scoped local walk (document order) instead of live
	// getElementsByTagName whole-document scans.
	const tables: Element[] = [];
	const rowsByTable = new Map<Element, Element[]>();
	const cells: Element[] = [];
	for (const element of walkElements(doc)) {
		const tag = element.tagName;
		if (tag === 'TABLE') {
			tables.push(element);
			rowsByTable.set(element, []);
		} else if (tag === 'TR') {
			// Attribute rows to every ancestor table (descendant semantics,
			// matching the previous per-table getElementsByTagName('tr') scan)
			let scope: Element | null = element.parentElement;
			while (scope) {
				if (scope.tagName === 'TABLE') {
					rowsByTable.get(scope)?.push(element);
				}
				scope = scope.parentElement;
			}
		} else if (tag === 'TD') {
			cells.push(element);
		}
	}

	// First check if this looks like an old-style table-based layout
	const hasTableLayout = tables.some(table => {
		const width = parseInt(table.getAttribute('width') || '0');
		const style = getComputedStyle(table);
		const tableClass = getClassName(table).toLowerCase();
		return width > 400 ||
			(style?.width?.includes('px') && parseInt(style.width) > 400) ||
			table.getAttribute('align') === 'center' ||
			tableClass.includes('content') ||
			tableClass.includes('article') ||
			// Multi-column layout: a row with 2+ cells where at least one has an explicit width
			(rowsByTable.get(table) ?? []).some(row => {
				const rowCells = Array.from(row.children).filter(c => c.tagName === 'TD');
				return rowCells.length >= 2 && rowCells.some(c => c.getAttribute('width'));
			});
	});

	if (!hasTableLayout) {
		return null; // Don't try table-based extraction for modern layouts
	}

	const bestCell = findBestElement(cells);
	if (!bestCell) return null;

	// If there's more text outside the best cell than inside it,
	// tables are peripheral (TOC, intro boxes, data tables) — not the
	// main content container. Fall back to body.
	const bestCellWords = countWords(bestCell.textContent || '');
	const bodyWords = countWords((doc.body || doc.documentElement).textContent || '');
	if (bestCellWords * 2 < bodyWords) {
		return null;
	}

	return bestCell;
}

function findContentByScoring(doc: Document): Element | null {
	// Reuse findBestElement's explicit fail-closed threshold (minScore=50)
	// so the fallback never selects an arbitrary low-quality candidate
	// that merely scores above zero.
	return findBestElement(
		walkElements(doc).filter(el => BLOCK_ELEMENTS_SET.has(el.tagName.toLowerCase()))
	);
}

/**
 * Depth-first, document-order walk of every element under (and
 * including) the supplied root element. Local childNodes/children
 * traversal only — no selector-engine or live-collection scans.
 */
function walkElements(root: Document | Element): Element[] {
	const out: Element[] = [];
	const stack: Element[] = [];
	const element = 'documentElement' in root ? root.documentElement : root;
	if (element) stack.push(element);
	while (stack.length > 0) {
		const element = stack.pop();
		if (!element) break;
		// Push children reversed so they are visited in document order.
		const children = element.children;
		for (let i = children.length - 1; i >= 0; i--) {
			const child = children.item(i);
			if (child) stack.push(child);
		}
		out.push(element);
	}
	return out;
}

/**
 * Build a descriptive CSS selector for an element, walking up to (but not
 * including) the boundary document's root element. Class names containing
 * CSS-special characters are filtered out so the selector stays valid.
 */
export function getElementSelector(element: Element, doc: Document): string {
	const parts: string[] = [];
	let current: Element | null = element;

	while (current && current !== doc.documentElement) {
		let selector = current.tagName.toLowerCase();
		if (current.id) {
			selector += '#' + current.id;
		} else if (getClassName(current)) {
			const safe = getClassName(current).trim().split(/\s+/)
				.filter(cls => !UNSAFE_CSS_CLASS_RE.test(cls));
			if (safe.length) {
				selector += '.' + safe.join('.');
			}
		}
		parts.unshift(selector);
		current = current.parentElement;
	}

	return parts.join(' > ');
}
