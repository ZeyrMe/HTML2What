/**
 * RFC-6201 Story C — recover-stage ownership of the metadata-block family.
 *
 * The h1-adjacent byline/metadata-block removal (previously an inline
 * branch of the recover port plus the legacy `src/removals/metadata-block`
 * helper) moved verbatim into this recover-stage module. The module owns
 * the whole family pass:
 *
 * 1. gate on the canonical stage metadata view (`published` or `author`
 *    already extracted) — only then is a short date-containing sibling of
 *    the first `h1` removed, avoiding false removals of legitimate
 *    content;
 * 2. unconditionally strip `<wbr>` word-break hints — they carry no
 *    content but cause unwanted whitespace during standardization.
 *
 * Ordering contract (unchanged): this is the first pass of the recover
 * stage, before external footnote adoption and all family recovery
 * handlers. The port only wires canonical stage input/output — the
 * `metadata-block` change flag and the `removeMetadataBlock` profile step
 * key stay exactly as before.
 *
 * Module constraints: depends only on the DOM-free canonical stage input
 * contract; no session, host globals, exporter, or other stage import.
 */

import type { CanonicalStageInputMetadata } from '../canonical-input';

/** Matches dates: "March 24, 2026", "24 March 2026", or "2026-04-07" */
const DATE_RE = /\b(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}[\s,]+\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})\b/i;

/** Result of one metadata-block family recovery pass over the working subtree. */
export interface MetadataBlockRecoveryStats {
	/** Whether the metadata gate (`published` || `author`) applied — the port's `metadata-block` change flag. */
	readonly applied: boolean;
}

/**
 * Tag match mirroring the HTML-document semantics of a CSS type selector
 * (`querySelector('h1')` matches case-insensitively against the local name).
 */
function matchesTag(el: Element, tag: string): boolean {
	return el.localName.toLowerCase() === tag;
}

/** Document-order depth-first search for the first element with `tag` under `root` (root excluded). */
function findFirstByTag(root: Element, tag: string): Element | undefined {
	for (const child of Array.from(root.children)) {
		if (matchesTag(child, tag)) return child;
		const found = findFirstByTag(child, tag);
		if (found) return found;
	}
	return undefined;
}

/** Collect elements whose tag is in `tags`, in document order, under `root` (root excluded). */
function collectByTags(root: Element, tags: readonly string[]): Element[] {
	const out: Element[] = [];
	const visit = (el: Element): void => {
		for (const child of Array.from(el.children)) {
			if (tags.some(t => matchesTag(child, t))) out.push(child);
			visit(child);
		}
	};
	visit(root);
	return out;
}

/**
 * Removes a date-containing block that is a direct sibling of the h1.
 * Complements removeHeroHeader (which targets containers wrapping h1+time together)
 * and the inline metadata-div removal in removeByContentPattern (position-based).
 * Only called when metadata extraction already confirmed the sibling is a byline
 * (metadata.published || metadata.author), to avoid removing legitimate content.
 */
function removeMetadataBlock(mainContent: Element): void {
	const contentH1 = findFirstByTag(mainContent, 'h1');
	if (!contentH1) return;

	let sibling = contentH1.nextElementSibling;
	for (let i = 0; i < 3 && sibling; i++) {
		const next = sibling.nextElementSibling;
		const text = sibling.textContent?.trim() || '';
		// Short element adjacent to h1 containing a date — it's a metadata block
		if (text.length > 0 && text.length < 300) {
			let hasDate = DATE_RE.test(text);
			if (!hasDate) {
				for (const el of collectByTags(sibling, ['p', 'time'])) {
					if (DATE_RE.test(el.textContent?.trim() || '')) { hasDate = true; break; }
				}
			}
			if (hasDate) {
				sibling.remove();
				break;
			}
		}
		sibling = next;
	}
}

/**
 * Run the metadata-block family recovery pass over `root` using the
 * canonical stage metadata view. Mutations happen in place on the working
 * clone; the returned `applied` flag mirrors the historical `metadata-block`
 * change entry (true whenever the gate — not the removal — fired).
 */
export function recoverMetadataBlockFamily(
	root: Element,
	metadata: Pick<CanonicalStageInputMetadata, 'published' | 'author'>
): MetadataBlockRecoveryStats {
	let applied = false;
	if (metadata.published || metadata.author) {
		removeMetadataBlock(root);
		applied = true;
	}
	// Remove <wbr> elements — word break opportunity hints that carry no
	// content but cause unwanted whitespace during standardization.
	// Collected first (document order), then removed, mirroring the previous
	// static-NodeList snapshot semantics.
	for (const el of collectByTags(root, ['wbr'])) el.remove();
	return { applied };
}
