/**
 * RFC-6201 find-stage candidate scoring.
 *
 * Owns the pure scoring/candidate abilities used only by the find stage's
 * location family: `scoreElement` (element content-quality score),
 * `findBestElement` (best candidate above a threshold), and the
 * `ContentScore` candidate type. These were split out of the legacy
 * `ContentScorer` module along with the filter-stage removal pass — the
 * removal pass never calls them (it uses its own removal heuristics), so
 * they are find-owned, not shared. Behavior, constants, and thresholds are
 * unchanged. Consumed only by `src/stages/find/locate.ts`.
 *
 * Module constraints: depends only on shared constants and DOM utility
 * helpers; no session, orchestrator, stage, or exporter imports; every
 * element/document is injected.
 */

import { FOOTNOTE_INLINE_REFERENCES, FOOTNOTE_LIST_SELECTORS } from '../../constants';
import { countWords } from '../../utils';
import { getClassName } from '../../utils/dom';

// Date pattern for content scoring (extended with year)
const contentDatePattern = /\b(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*,?\s+\d{4})\b/i;

// Author attribution pattern for content scoring
const contentAuthorPattern = /\b(?:by|written by|author:)\s+[A-Za-z\s]+\b/i;

/**
 * Root-scoped, document-order descendant walk.
 *
 * RFC-6201 Story C: replaces whole-tree queries (`getElementsByTagName`,
 * `querySelector`) inside `scoreElement` with an explicit `childNodes`
 * traversal of the candidate subtree only. The root element itself is
 * excluded, matching `getElementsByTagName` semantics on the scoring root.
 */
function forEachDescendant(root: Element, visit: (element: Element) => void): void {
	const walk = (node: Node): void => {
		const children = node.childNodes;
		for (let i = 0; i < children.length; i++) {
			const child = children.item(i);
			if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
				const element = child as Element;
				visit(element);
				walk(element);
			}
		}
	};
	walk(root);
}

/** Count descendants with the given tag name, root excluded (document order). */
function countDescendantsByTagName(root: Element, tagName: string): number {
	let count = 0;
	forEachDescendant(root, (element) => {
		if (element.tagName.toLowerCase() === tagName) count++;
	});
	return count;
}

/** Collect descendants with the given tag name, root excluded (document order). */
function collectDescendantsByTagName(root: Element, tagName: string): Element[] {
	const elements: Element[] = [];
	forEachDescendant(root, (element) => {
		if (element.tagName.toLowerCase() === tagName) elements.push(element);
	});
	return elements;
}

/**
 * Root-scoped selector existence check: true when any strict descendant of
 * `root` matches `selectors`. Equivalent to `root.querySelector(selectors)`
 * truthiness (selector matching is document-evaluated for both), but scoped
 * to an explicit descendant walk instead of a whole-tree query.
 */
function hasDescendantMatching(root: Element, selectors: string): boolean {
	let found = false;
	forEachDescendant(root, (element) => {
		if (found) return;
		if (element.matches(selectors)) found = true;
	});
	return found;
}

/**
 * Local ancestor walk replacing `closest`: returns the nearest ancestor
 * (starting at `element` itself, per `closest` semantics) with the given tag
 * name, or `null`. Stops at the parentElement boundary — never crosses into
 * document-level traversal.
 */
function closestByTagName(element: Element, tagName: string): Element | null {
	let current: Element | null = element;
	while (current) {
		if (current.tagName.toLowerCase() === tagName) return current;
		current = current.parentElement;
	}
	return null;
}

export interface ContentScore {
	score: number;
	element: Element;
}

export function scoreElement(element: Element): number {
	let score = 0;

	// Text density
	const text = element.textContent || '';
	const words = countWords(text);
	score += words;

	// Paragraph ratio
	const paragraphs = countDescendantsByTagName(element, 'p');
	score += paragraphs * 10;

	// Comma counting — prose text has commas, navigation doesn't
	const commas = text.split(/,/).length - 1;
	score += commas;

	// Image ratio (penalize high image density)
	const images = countDescendantsByTagName(element, 'img');
	const imageDensity = images / (words || 1);
	score -= imageDensity * 3;

	// Position bonus (center/right elements)
	try {
		const style = element.getAttribute('style') || '';
		const align = element.getAttribute('align') || '';
		const isRightSide = style.includes('float: right') ||
						   style.includes('text-align: right') ||
						   align === 'right';
		if (isRightSide) score += 5;
	} catch (e) {
		// Ignore position if we can't get style
	}

	// Content indicators
	const hasDate = contentDatePattern.test(text);
	if (hasDate) score += 10;

	const hasAuthor = contentAuthorPattern.test(text);
	if (hasAuthor) score += 10;

	// Check for common content classes/attributes
	const className = getClassName(element).toLowerCase();
	if (className.includes('content') || className.includes('article') || className.includes('post')) {
		score += 15;
	}

	// Check for footnotes/references
	const hasFootnotes = hasDescendantMatching(element, FOOTNOTE_INLINE_REFERENCES);
	if (hasFootnotes) score += 10;

	const hasFootnotesList = hasDescendantMatching(element, FOOTNOTE_LIST_SELECTORS);
	if (hasFootnotesList) score += 10;

	// Check for nested tables (penalize)
	const nestedTables = countDescendantsByTagName(element, 'table');
	score -= nestedTables * 5;

	// Additional scoring for table cells
	if (element.tagName.toLowerCase() === 'td') {
		// Table cells get a bonus for being in the main content area
		const parentTable = closestByTagName(element, 'table');
		if (parentTable) {
			// Only favor cells in tables that look like old-style content layouts
			const tableWidth = parseInt(parentTable.getAttribute('width') || '0');
			const tableAlign = parentTable.getAttribute('align') || '';
			const tableClass = getClassName(parentTable).toLowerCase();
			const isTableLayout =
				tableWidth > 400 || // Common width for main content tables
				tableAlign === 'center' ||
				tableClass.includes('content') ||
				tableClass.includes('article');

			if (isTableLayout) {
				// Additional checks to ensure this is likely the main content cell
				const allCells = collectDescendantsByTagName(parentTable, 'td');
				const cellIndex = allCells.indexOf(element as HTMLTableCellElement);
				const isCenterCell = cellIndex > 0 && cellIndex < allCells.length - 1;

				if (isCenterCell) {
					score += 10;
				}
			}
		}
	}

	// Link density as a multiplier — scales the score down proportionally
	// rather than applying a fixed penalty. Capped at 0.5 reduction to
	// avoid over-penalizing link-heavy content like blog index pages.
	const linkElements = collectDescendantsByTagName(element, 'a');
	let linkTextLength = 0;
	for (const link of linkElements) {
		linkTextLength += (link.textContent || '').length;
	}
	const textLength = text.length || 1;
	const linkDensity = Math.min(linkTextLength / textLength, 0.5);
	score *= (1 - linkDensity);

	return score;
}

export function findBestElement(elements: Element[], minScore: number = 50): Element | null {
	let bestElement: Element | null = null;
	let bestScore = 0;

	elements.forEach(element => {
		const score = scoreElement(element);
		if (score > bestScore) {
			bestScore = score;
			bestElement = element;
		}
	});

	return bestScore > minScore ? bestElement : null;
}
