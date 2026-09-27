/**
 * RFC-6201 find-stage schema.org text family (migrated verbatim out of the
 * retired extraction-session runtime shell; the shell was deleted by
 * RFC-7201 Story C).
 *
 * Owns the two schema.org helpers that historically lived as session
 * methods — `_getSchemaText` and `_findElementBySchemaText` — moved verbatim:
 * same text/articleBody/@graph precedence, same recursion depth cap (10),
 * same first-paragraph search phrase (first 100 chars of the first blank-line
 * separated paragraph), same 80% word threshold, same smallest-element
 * selection, same root skip. The local element scan is a static,
 * document-order DFS over `childNodes` (root-excluding) — no selector
 * engine and no live-NodeList mutation hazards. The only
 * change is ownership and injection:
 * schema data and DOM nodes are explicit parameters instead of session state.
 *
 * Module constraints:
 * - Depends only on shared utils (`countWords`, `isRecord`); no session,
 *   orchestrator, extractor, exporter, or StageHost imports.
 * - No host globals (`window`, `document`); every DOM node is injected.
 */

import { countWords } from '../../utils';
import { isRecord } from '../../utils/unknown';

/** Maximum recursion depth when walking nested schema.org arrays/@graph. */
const MAX_SCHEMA_DEPTH = 10;

/** Minimum ratio of element words to schema words for a match (80%). */
const SCHEMA_WORD_THRESHOLD = 0.8;

/** Collect descendants of `node` (excluding `node` itself) in document order. */
function collectDescendants(node: Node, out: Element[]): void {
	// Snapshot childNodes: it is a live NodeList, and a static traversal
	// keeps iteration deterministic even if the tree mutates mid-scan.
	const children = Array.from(node.childNodes);
	for (const child of children) {
		if (child.nodeType === 1 /* Node.ELEMENT_NODE */) {
			const el = child as Element;
			out.push(el);
			collectDescendants(el, out);
		}
	}
}

/** Length of the first-paragraph search phrase (characters). */
const SEARCH_PHRASE_LENGTH = 100;

/**
 * Extract text content from schema.org data (e.g. SocialMediaPosting, Article)
 */
export function getSchemaText(schemaOrgData: unknown, depth: number = 0): string {
	if (!schemaOrgData || depth > MAX_SCHEMA_DEPTH) return '';

	const items = Array.isArray(schemaOrgData) ? schemaOrgData : [schemaOrgData];
	for (const item of items) {
		// Recurse into nested arrays
		if (Array.isArray(item)) {
			const found = getSchemaText(item, depth + 1);
			if (found) return found;
			continue;
		}
		if (isRecord(item) && typeof item.text === 'string') {
			return item.text;
		}
		if (isRecord(item) && typeof item.articleBody === 'string') {
			return item.articleBody;
		}
		// Traverse @graph arrays (common in JSON-LD with multiple entities)
		if (isRecord(item) && Array.isArray(item['@graph'])) {
			const found = getSchemaText(item['@graph'], depth + 1);
			if (found) return found;
		}
	}
	return '';
}

/**
 * Find the smallest DOM element whose text contains the search phrase
 * and whose word count is at least 80% of the expected count.
 */
export function findElementBySchemaText(root: Element, schemaText: string): Element | null {
	const firstPara = schemaText.split(/\n\s*\n/)[0]?.trim() || '';
	const searchPhrase = firstPara.substring(0, SEARCH_PHRASE_LENGTH).trim();
	if (!searchPhrase) return null;

	const schemaWordCount = countWords(schemaText);
	let bestMatch: Element | null = null;
	let bestSize = Infinity;

	const allElements: Element[] = [];
	collectDescendants(root, allElements);
	for (const el of allElements) {

		const elText = el.textContent || '';
		if (!elText.includes(searchPhrase)) continue;

		const elWords = countWords(elText);
		if (elWords >= schemaWordCount * SCHEMA_WORD_THRESHOLD && elWords < bestSize) {
			bestSize = elWords;
			bestMatch = el;
		}
	}

	return bestMatch;
}
