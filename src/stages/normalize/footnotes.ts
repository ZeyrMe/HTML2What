import { FOOTNOTE_LIST_SELECTORS, FOOTNOTE_INLINE_REFERENCES, BLOCK_LEVEL_ELEMENTS } from '../../constants';
import { transferContent, parseHTML, serializeHTML, getClassName } from '../../utils/dom';
import { isElement, isTextNode } from '../../utils';
import { removeOrphanedDividers } from './cleanup';

/**
 * Canonical RFC-6201 normalize-stage footnote contract.
 *
 * `standardizeFootnotes(element)` owns the full footnote normalization pass:
 * it discovers footnote definitions and inline references via root-scoped
 * local walks over the given element's subtree (no selector-engine queries
 * against the live document), rewrites references to the canonical
 * `<sup id="fnref:N[-K]"><a href="#fn:N"></a></sup>` form, appends the
 * standardized footnote list container, removes consumed source nodes via the
 * pending-removal pass, and reports whether the subtree changed.
 *
 * Pipeline contract: `standardizeFootnotes` is idempotent over its own
 * output. A subtree already carrying a canonical footnote section (a single
 * `div#footnotes` whose only child is an `ol` of `li.footnote` items with
 * `fn:N` ids, with no other footnote-list sources and no non-canonical
 * inline references) is left untouched and reported as 0 changes; a second
 * call never re-appends or rewrites footnote output. `FOOTNOTE_SECTION_RE`
 * is the shared heading heuristic consumed by the recover stage's
 * external-footnote adoption.
 */

// Matches heading text for loose footnote section delimiters
export const FOOTNOTE_SECTION_RE = /^(foot\s*notes?|end\s*notes?|notes?|references?)$/i;

// Return/backref symbols used as backlink text (Unicode arrows + ASCII caret)
const BACKREF_SYMBOLS_RE = /^[\^\u21A9\u21A5\u2191\u21B5\u2934\u2935\u23CE]+$/;

// MediaWiki cite_ref backref href pattern
const CITE_REF_RE = /^#cite_ref-/;

// Numeric footnote marker with optional wrapping brackets/parens (e.g. "1", "[1]", "(23)", "([1])").
// Capture group 1 is the digits. Wrappers are matched loosely — this is a filter, not an identifier.
const FOOTNOTE_MARKER_RE = /^\[?\(?(\d{1,4})\)?\]?$/;

function cloneElement(element: Element): Element {
	const clone = element.cloneNode(true);
	if (!isElement(clone)) throw new Error('Cloning an Element did not produce an Element');
	return clone;
}

// Lowercase fragment id from an anchor's href (part after the last '#').
function getHrefFragment(anchor: Element | null): string {
	const href = anchor?.getAttribute('href') || '';
	return href.split('#').pop()?.toLowerCase() || '';
}

type FootnoteData = { content: Element; originalId: string; refs: string[] };
type FootnoteCollection = Record<number, FootnoteData>;
type CollectState = {
	footnotes: FootnoteCollection;
	processedIds: Set<string>;
	count: number;
};

// Per-selector rules for extracting the footnote id from an inline reference element.
// First matching selector wins. Arxiv's multi-citation `cite.ltx_cite` is handled as
// a special case in standardizeFootnotes, not through this table.
const isAnchor = (el: Element): boolean => el.tagName.toLowerCase() === 'a';

const INLINE_REF_EXTRACTORS: Array<{ selector: string; extract: (el: Element) => string }> = [
	{
		selector: 'sup.footnoteref',
		extract: (el) => {
			// First descendant anchor with id^="footnoteref-" (el excluded),
			// in document order — replaces querySelector('a[id^="footnoteref-"]').
			const link = findFirstDescendant(el, child => isAnchor(child) && child.id.startsWith('footnoteref-'));
			return link?.id.match(/^footnoteref-(\d+)$/)?.[1] || '';
		},
	},
	// Nature.com
	{ selector: 'a[id^="ref-link"]', extract: (el) => el.textContent?.trim() || '' },
	// Science.org
	{
		selector: 'a[role="doc-biblioref"]',
		extract: (el) => {
			const xmlRid = el.getAttribute('data-xml-rid');
			if (xmlRid) return xmlRid;
			const href = el.getAttribute('href') || '';
			return href.startsWith('#core-R') ? href.replace('#core-', '') : '';
		},
	},
	// Substack
	{
		selector: 'a.footnote-anchor, span.footnote-hovercard-target a',
		extract: (el) => (el.id?.replace('footnote-anchor-', '') || '').toLowerCase(),
	},
	// MediaWiki / Wikipedia: take the id from the last matching descendant anchor
	// in document order — replaces querySelectorAll('a') iteration.
	{
		selector: 'sup.reference',
		extract: (el) => {
			let id = '';
			for (const link of collectDescendants(el, isAnchor)) {
				const href = link.getAttribute('href') || '';
				const match = href.split('/').pop()?.match(/(?:cite_note|cite_ref)-(.+)/);
				const matchedId = match?.[1];
				if (matchedId) id = matchedId.toLowerCase();
			}
			return id;
		},
	},
	{
		selector: 'sup[id^="fnref:"], span[id^="fnref:"]',
		extract: (el) => el.id.replace('fnref:', '').toLowerCase(),
	},
	{ selector: 'sup[id^="fnr"]', extract: (el) => el.id.replace('fnr', '').toLowerCase() },
	{
		selector: 'sup.footnote-reference',
		extract: (el) => {
			// First descendant anchor with href^="#" (el excluded), in document
			// order — replaces querySelector('a[href^="#"]').
			const link = findFirstDescendant(el, child => isAnchor(child) && (child.getAttribute('href') || '').startsWith('#'));
			return getHrefFragment(link);
		},
	},
	{
		selector: 'span.footnote-reference',
		// LessWrong uses id="fnrefXXX" on the span when data-footnote-id is missing.
		extract: (el) => {
			const attrId = el.getAttribute('data-footnote-id') || '';
			if (attrId) return attrId;
			return el.id?.startsWith('fnref') ? el.id.replace('fnref', '').toLowerCase() : '';
		},
	},
	{ selector: 'span.footnote-link', extract: (el) => el.getAttribute('data-footnote-id') || '' },
	{ selector: 'a.citation', extract: (el) => el.textContent?.trim() || '' },
	{ selector: 'a[id^="fnref"]', extract: (el) => el.id.replace('fnref', '').toLowerCase() },
	// O'Reilly/HTMLBook: <a data-type="noteref" href="chNN.html#chMMfnK"> — the id is the
	// href fragment, which may include a same-document filename prefix.
	{ selector: 'a[data-type="noteref"]', extract: (el) => getHrefFragment(el) },
];

// Module-private local depth-first walk over childNodes (root excluded) in
// document order, returning the first descendant element matching pred.
function findFirstDescendant(root: Element, pred: (el: Element) => boolean): Element | null {
	for (const child of Array.from(root.childNodes)) {
		if (isElement(child)) {
			if (pred(child)) return child;
			const nested = findFirstDescendant(child, pred);
			if (nested) return nested;
		}
	}
	return null;
}

// Module-private local depth-first walk over childNodes (root excluded) in
// document order, returning every descendant element matching pred.
function collectDescendants(root: Element, pred: (el: Element) => boolean): Element[] {
	const out: Element[] = [];
	const visit = (node: Element): void => {
		for (const child of Array.from(node.childNodes)) {
			if (isElement(child)) {
				if (pred(child)) out.push(child);
				visit(child);
			}
		}
	};
	visit(root);
	return out;
}

class FootnoteHandler {
	private doc: Document;
	private pendingRemovals: Element[] = [];

	constructor(doc: Document) {
		this.doc = doc;
	}

	private makeRefId(footnoteNumber: string, refsLength: number): string {
		return refsLength > 0 ? `fnref:${footnoteNumber}-${refsLength + 1}` : `fnref:${footnoteNumber}`;
	}

	private mergeFootnotes(target: FootnoteCollection, source: FootnoteCollection): void {
		for (const [num, data] of Object.entries(source)) {
			const n = parseInt(num);
			if (!target[n]) target[n] = data;
		}
	}

	// Record a footnote if id is non-empty and unseen. Without explicitNum, assigns
	// the next sequential slot. With explicitNum, uses that key and advances state.count
	// past it so later sequential adds don't collide.
	private addFootnote(state: CollectState, id: string, content: Element, explicitNum?: number): boolean {
		if (!id || state.processedIds.has(id)) return false;
		const key = explicitNum ?? state.count;
		state.footnotes[key] = { content, originalId: id, refs: [] };
		state.processedIds.add(id);
		if (explicitNum === undefined) {
			state.count++;
		} else if (explicitNum >= state.count) {
			state.count = explicitNum + 1;
		}
		return true;
	}

	createFootnoteItem(
		footnoteNumber: number,
		content: string | Element,
		refs: string[]
	): HTMLLIElement {
		const doc = typeof content === 'string' ? this.doc : content.ownerDocument;
		const isElement = (node: Node): node is Element => node.nodeType === 1;
		const hasDescendantImgOrBr = (el: Element): boolean => {
			for (const child of Array.from(el.childNodes)) {
				if (!isElement(child)) continue;
				const tag = child.tagName.toLowerCase();
				if (tag === 'img' || tag === 'br') return true;
				if (hasDescendantImgOrBr(child)) return true;
			}
			return false;
		};
		const newItem = doc.createElement('li');
		newItem.className = 'footnote';
		newItem.id = `fn:${footnoteNumber}`;

		if (typeof content === 'string') {
			const paragraph = doc.createElement('p');
			paragraph.appendChild(parseHTML(doc, content));
			newItem.appendChild(paragraph);
		} else {
			const children = Array.from(content.children);
			const hasParagraphs = children.some(c => c.tagName.toLowerCase() === 'p');
			const hasBlockChildren = children.some(c => BLOCK_LEVEL_ELEMENTS.has(c.tagName.toLowerCase()));
			if (!hasParagraphs && !hasBlockChildren) {
				// Wrap inline content in a paragraph
				const paragraph = doc.createElement('p');
				transferContent(content, paragraph);
				this.removeBackrefs(paragraph);
				newItem.appendChild(paragraph);
			} else if (!hasParagraphs && hasBlockChildren) {
				// Append block children directly to avoid invalid <p><div> nesting
				children.forEach(child => {
					if (this.isBackrefLink(child)) return;
					const clone = cloneElement(child);
					this.removeBackrefs(clone);
					newItem.appendChild(clone);
				});
			} else {
				children.forEach(child => {
					if (this.isBackrefLink(child)) return;
					if (child.tagName.toLowerCase() === 'p') {
						if (!child.textContent?.trim() && !hasDescendantImgOrBr(child)) return;
						const newP = doc.createElement('p');
						transferContent(child, newP);
						this.removeBackrefs(newP);
						newItem.appendChild(newP);
					} else {
						const clone = cloneElement(child);
						this.removeBackrefs(clone);
						newItem.appendChild(clone);
					}
				});
			}
		}

		// Replicates the old `p:last-of-type` query: the first element, in
		// document order, that is a `p` and the last `p` among its parent's
		// element children. Scope stays within newItem.
		const elementChildren = (el: Element): Element[] => {
			const out: Element[] = [];
			el.childNodes.forEach(node => {
				if (node.nodeType === 1) out.push(node as Element);
			});
			return out;
		};
		const isLastOfTypeP = (el: Element): boolean => {
			if (el.tagName.toLowerCase() !== 'p') return false;
			const parent = el.parentElement;
			if (!parent) return true;
			const siblings = elementChildren(parent);
			for (let i = siblings.length - 1; i >= 0; i--) {
			const sibling = siblings[i];
				if (sibling && sibling.tagName.toLowerCase() === 'p') return sibling === el;
			}
			return false;
		};
		const findFirstLastOfTypeP = (root: Element): Element | null => {
			for (const child of elementChildren(root)) {
				if (isLastOfTypeP(child)) return child;
				const found = findFirstLastOfTypeP(child);
				if (found) return found;
			}
			return null;
		};

		const lastParagraph = findFirstLastOfTypeP(newItem) || newItem;
		refs.forEach((refId, index) => {
			const backlink = doc.createElement('a');
			backlink.href = `#${refId}`;
			backlink.title = 'return to article';
			backlink.className = 'footnote-backref';
			backlink.textContent = '↩';
			if (index < refs.length - 1) {
				backlink.textContent += ' ';
			}
			lastParagraph.appendChild(backlink);
		});

		return newItem;
	}

	collectFootnotes(element: Element): FootnoteCollection {
		const state: CollectState = { footnotes: {}, processedIds: new Set(), count: 1 };
		// Local selector-equivalent scans: depth-first walks over childNodes
		// (root excluded, document order, static snapshot via Array.from).
		const collectMatches = (root: Node, selector: string): Element[] => {
			const out: Element[] = [];
			const visit = (node: Node): void => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child) && child.matches(selector)) out.push(child);
					visit(child);
				}
			};
			visit(root);
			return out;
		};
		const findFirstMatch = (root: Node, selector: string): Element | null =>
			collectMatches(root, selector)[0] ?? null;
		const hasMatch = (root: Node, selector: string): boolean =>
			collectMatches(root, selector).length > 0;
		const footnoteLists = collectMatches(element, FOOTNOTE_LIST_SELECTORS);
		footnoteLists.forEach(list => {
			// Wikidot uses div.footnotes-footer containing div.footnote-footer children
			if (list.matches('div.footnotes-footer')) {
				const footnoteDivs = collectMatches(list, 'div.footnote-footer');
				footnoteDivs.forEach(div => {
					const match = (div.id || '').match(/^footnote-(\d+)$/);
					const id = match?.[1];
					if (!id) return;
					if (state.processedIds.has(id)) return;
					// Clone to avoid modifying the original DOM
					const clone = cloneElement(div);
					const backLink = findFirstMatch(clone, 'a');
					if (backLink) backLink.remove();
					const text = serializeHTML(clone).replace(/^\s*\.\s*/, '');
					const contentDiv = element.ownerDocument.createElement('div');
					contentDiv.appendChild(parseHTML(element.ownerDocument, text.trim()));
					this.addFootnote(state, id, contentDiv);
				});
				return;
			}

			// pulldown-cmark / mdBook / zola: standalone div.footnote-definition.
			// Skip if wrapped in div.footnote-definitions (handled by the next branch).
			if (list.matches('div.footnote-definition') && !list.parentElement?.matches('div.footnote-definitions')) {
				const id = (list.id || '').toLowerCase();
				const clone = cloneElement(list);
				const label = findFirstMatch(clone, 'sup.footnote-definition-label');
				if (label) label.remove();
				this.addFootnote(state, id, clone);
				return;
			}

			// Hugo/org-mode: div.footnote-definitions containing div.footnote-definition children
			// Each child: <sup id="footnote-N"><a href="#footnote-reference-N">N</a></sup>
			//              <div class="footnote-body"><p>content</p></div>
			if (list.matches('div.footnote-definitions')) {
				const defs = collectMatches(list, 'div.footnote-definition');
				defs.forEach(def => {
					const supEl = findFirstMatch(def, 'sup[id]');
					const body = findFirstMatch(def, '.footnote-body');
					if (!supEl || !body) return;
					this.addFootnote(state, (supEl.id || '').toLowerCase(), cloneElement(body));
				});
				const parent = list.parentElement;
				if (parent && parent !== element && parent.classList?.contains('footnotes')) {
					this.pendingRemovals.push(parent);
				}
				return;
			}

			// Easy Footnotes WP plugin: li items have no id, id is on a child span
			if (list.matches('ol.easy-footnotes-wrapper')) {
				const items = collectMatches(list, 'li.easy-footnote-single');
				items.forEach(li => {
					const idSpan = findFirstMatch(li, 'span[id^="easy-footnote-bottom-"]');
					if (!idSpan) return;
					const clone = cloneElement(li);
					findFirstMatch(clone, 'span[id^="easy-footnote-bottom-"]')?.remove();
					findFirstMatch(clone, 'a.easy-footnote-to-top')?.remove();
					this.addFootnote(state, idSpan.id.toLowerCase(), clone);
				});
				// Track empty anchor spans left in the body by the plugin for later removal
				collectMatches(element, 'span.easy-footnote-margin-adjust').forEach(span => {
					this.pendingRemovals.push(span);
				});
				return;
			}

			// GNU Texinfo / makeinfo: <div class="footnotes-segment"> with a heading per
			// footnote — <h5 class="footnote-body-heading"><a id="FOOTn" href="#DOCFn">(n)</a></h5>
			// followed by the body <p>. Inline markers (<a class="footnote" id="DOCFn"
			// href="#FOOTn">) reference the heading anchor id, so register under that id.
			if (list.matches('div.footnotes-segment')) {
				const headings = collectMatches(list, 'h5.footnote-body-heading');
				headings.forEach(heading => {
					const id = (findFirstMatch(heading, 'a[id]')?.id || '').toLowerCase();
					if (!id) return;
					const contentDiv = element.ownerDocument.createElement('div');
					let sibling = heading.nextElementSibling;
					while (sibling && !(sibling.tagName.toLowerCase() === 'h5'
						&& sibling.classList?.contains('footnote-body-heading'))) {
						if (sibling.textContent?.trim() || hasMatch(sibling, 'img, br')) {
							contentDiv.appendChild(sibling.cloneNode(true));
						}
						sibling = sibling.nextElementSibling;
					}
					this.addFootnote(state, id, contentDiv);
				});
				this.pendingRemovals.push(list);
				return;
			}

			// Substack has individual footnote divs with no parent
			if (list.matches('div.footnote[data-component-name="FootnoteToDOM"]')) {
				const anchor = findFirstMatch(list, 'a.footnote-number');
				const content = findFirstMatch(list, '.footnote-content');
				if (anchor && content) {
					this.addFootnote(state, anchor.id.replace('footnote-', '').toLowerCase(), content);
				}
				return;
			}

			const items = collectMatches(list, 'li, div[role="listitem"]');
			items.forEach(li => {
				const { id, content } = this.extractListItemIdAndContent(li);
				this.addFootnote(state, id, content || li);
			});
		});

		const fallbacks = [
			this.tryDataTypeFootnotes,
			this.tryGenericIdDetection,
			this.tryWordExport,
			this.tryGoogleDocs,
			this.tryLabeledSection,
			this.tryLooseFootnotes,
			this.tryClassFootnote,
			this.tryBrSeparatedFootnotes,
		];
		for (const fallback of fallbacks) {
			if (state.count > 1) break;
			fallback.call(this, element, state);
		}

		return state.footnotes;
	}

	// O'Reilly / HTMLBook: footnote definitions are <p data-type="footnote" id="chNNfnK">,
	// each opening with a <sup><a href="#…-marker">K</a></sup> backlink. The body text
	// (including the inline <a data-type="noteref"> markers) is otherwise indistinguishable
	// from definitions to tryGenericIdDetection, which would mis-collect surrounding
	// paragraphs as footnote content (#296), so handle this explicit markup first.
	private tryDataTypeFootnotes(element: Element, state: CollectState): void {
		// Local depth-first walk over descendants (root excluded) in document order,
		// replacing selector-engine scans inside this fallback.
		const defs: Element[] = [];
		const visitDefs = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)
					&& child.tagName.toLowerCase() === 'p'
					&& child.getAttribute('data-type') === 'footnote'
					&& child.id) {
					defs.push(child);
				}
				visitDefs(child);
			}
		};
		visitDefs(element);
		defs.forEach(def => {
			const id = (def.id || '').toLowerCase();
			if (!id) return;
			const contentDiv = element.ownerDocument.createElement('div');
			const clone = cloneElement(def);
			// Strip the leading backlink marker (<sup><a href="#…-marker">K</a></sup>).
			const marker = clone.firstElementChild;
			if (marker && marker.tagName.toLowerCase() === 'sup' && this.markerHasHrefAnchor(marker)) {
				marker.remove();
				this.trimLeadingWhitespace(clone);
			}
			contentDiv.appendChild(clone);
			this.addFootnote(state, id, contentDiv);
			this.pendingRemovals.push(def);
		});
	}

	// First anchor with a '#' in its href, found via a local depth-first walk over
	// the marker's descendants (marker itself excluded), preserving document order.
	private markerHasHrefAnchor(marker: Element): boolean {
		const visitAnchor = (node: Node): boolean => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (child.tagName.toLowerCase() === 'a'
						&& (child.getAttribute('href') || '').includes('#')) {
						return true;
					}
					if (visitAnchor(child)) return true;
				}
			}
			return false;
		};
		return visitAnchor(marker);
	}

	// Generic fallback: detect footnotes by numeric anchor text referencing an in-container id.
	private tryGenericIdDetection(element: Element, state: CollectState): void {
		const candidateRefs = new Map<string, Element[]>();
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting anchors whose href contains '#'.
		const anchors: Element[] = [];
		const visitAnchors = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)
					&& child.tagName.toLowerCase() === 'a'
					&& (child.getAttribute('href') || '').includes('#')) {
					anchors.push(child);
				}
				visitAnchors(child);
			}
		};
		visitAnchors(element);
		anchors.forEach(a => {
			const fragment = getHrefFragment(a);
			if (!fragment) return;
			const text = a.textContent?.trim() || '';
			if (!FOOTNOTE_MARKER_RE.test(text)) return;
			const references = candidateRefs.get(fragment) ?? [];
			references.push(a);
			candidateRefs.set(fragment, references);
		});

		if (candidateRefs.size < 2) return;

		const fragmentSet = new Set(candidateRefs.keys());
		// Local depth-first walk over element descendants (root excluded) in
		// document order, collecting potential footnote containers by tag name.
		const containerTags = new Set(['div', 'section', 'aside', 'footer', 'ol', 'ul']);
		const containers: Element[] = [];
		const visitContainers = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child) && containerTags.has(child.tagName.toLowerCase())) {
					containers.push(child);
				}
				visitContainers(child);
			}
		};
		visitContainers(element);
		let bestContainer: Element | null = null;
		let bestMatchCount = 0;

		containers.forEach(container => {
			const matchCount = this.findMatchingFootnoteElements(container, fragmentSet).length;
			if (matchCount >= 2 && matchCount >= bestMatchCount) {
				bestMatchCount = matchCount;
				bestContainer = container;
			}
		});
		if (!bestContainer) return;

		// Validate: require >=75% of external candidate refs (anchors outside the container,
		// i.e. not back-links) to point to footnote elements in this container.
		// This prevents equation/theorem cross-references in the body from being
		// mis-classified as footnotes when only a subset link to any one container.
		const orderedElements = this.findMatchingFootnoteElements(bestContainer, fragmentSet);
		const footnoteFragments = new Set(orderedElements.map(({ id }) => id));
		let externalTotal = 0, externalMatch = 0;
		candidateRefs.forEach((anchors, frag) => {
			if (anchors.some(a => bestContainer?.contains(a))) return; // back-link
			externalTotal++;
			if (footnoteFragments.has(frag)) externalMatch++;
		});
		if (externalMatch < Math.max(2, Math.ceil(externalTotal * 0.75))) bestContainer = null;

		orderedElements.forEach(({ el, id }) => {
			if (state.processedIds.has(id)) return;

			const contentDiv = element.ownerDocument.createElement('div');
			const clone = cloneElement(el);

			// Local depth-first walk (clone excluded) finding the first descendant
		// anchor in document order.
			const findFirstAnchor = (node: Node, pred: (a: Element) => boolean): Element | null => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child)) {
						if (child.tagName.toLowerCase() === 'a' && pred(child)) return child;
						const nested = findFirstAnchor(child, pred);
						if (nested) return nested;
					}
				}
				return null;
			};

			// Remove empty/numeric ID anchors (e.g. <a id="r1"></a> or <a id="r1">1.</a>)
			const idAnchor = findFirstAnchor(clone, a => a.id === id);
			if (idAnchor && (!idAnchor.textContent?.trim() || /^\d+[.)]*\s*$/.test(idAnchor.textContent.trim()))) {
				idAnchor.remove();
			}

			// Remove named anchor footnote marker (e.g. Gutenberg)
			const namedAnchor = findFirstAnchor(clone, a => a.hasAttribute('name'));
			if (namedAnchor && namedAnchor.getAttribute('name')?.toLowerCase() === id) {
				namedAnchor.remove();
			}

			const firstText = clone.childNodes[0];
			if (firstText && firstText.nodeType === 3 && firstText.textContent) {
				firstText.textContent = firstText.textContent.replace(/^\d+\.\s*/, '').replace(/^\s+/, '');
			}

			if (clone.matches('li')) {
				transferContent(clone, contentDiv);
			} else {
				contentDiv.appendChild(clone);
			}

			let sibling = el.nextElementSibling;
			while (sibling && !sibling.id) {
				const sibAnchorId = this.getChildAnchorId(sibling);
				if (sibAnchorId && fragmentSet.has(sibAnchorId)) break;
				contentDiv.appendChild(sibling.cloneNode(true));
				sibling = sibling.nextElementSibling;
			}

			this.addFootnote(state, id, contentDiv);
		});

		if (bestContainer) this.pendingRemovals.push(bestContainer);
	}

	// Microsoft Word HTML export: body refs use href="#_ftn[N]",
	// footnote list items contain back-links href="..#_ftnref[N]" (no IDs on elements).
	private tryWordExport(element: Element, state: CollectState): void {
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting anchors whose href contains a Word backref fragment.
		const wordBackrefs: Element[] = [];
		const collectBackrefs = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)
					&& child.tagName.toLowerCase() === 'a'
					&& (child.getAttribute('href') || '').includes('#_ftnref')) {
					wordBackrefs.push(child);
				}
				collectBackrefs(child);
			}
		};
		collectBackrefs(element);
		if (wordBackrefs.length < 2) return;

		const pairs: Array<{num: number, anchor: Element}> = [];
		wordBackrefs.forEach(anchor => {
			const match = getHrefFragment(anchor).match(/^_ftnref(\d+)$/);
			const number = match?.[1];
			if (number) pairs.push({ num: parseInt(number), anchor });
		});
		pairs.sort((a, b) => a.num - b.num);

		pairs.forEach(({ num, anchor }) => {
			const originalId = `_ftn${num}`;
			if (state.processedIds.has(originalId)) return;

			let container: Element | null = anchor.parentElement;
			while (container && container !== element) {
				const tag = container.tagName.toLowerCase();
				if (tag === 'p' || tag === 'div' || tag === 'li') break;
				container = container.parentElement;
			}
			if (!container || container === element) return;

			const clone = container.cloneNode(true) as Element;
			// Local depth-first walk returning the first descendant anchor (clone excluded)
			// whose href contains a Word backref fragment, in document order.
			const findBackref = (node: Node): Element | null => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child)) {
						if (child.tagName.toLowerCase() === 'a'
							&& (child.getAttribute('href') || '').includes('_ftnref')) {
							return child;
						}
						const nested = findBackref(child);
						if (nested) return nested;
					}
				}
				return null;
			};
			const backrefAnchor = findBackref(clone);
			if (backrefAnchor) {
				// Local parentElement walk replacing closest('sup'), bounded by the clone.
				let wrapSup: Element | null = backrefAnchor.parentElement;
				while (wrapSup && wrapSup !== clone && wrapSup.tagName.toLowerCase() !== 'sup') {
					wrapSup = wrapSup.parentElement;
				}
				if (wrapSup && wrapSup !== clone) wrapSup.remove();
				else backrefAnchor.remove();
			}

			const contentDiv = element.ownerDocument.createElement('div');
			contentDiv.appendChild(clone);

			this.addFootnote(state, originalId, contentDiv, num);
			this.pendingRemovals.push(container);
		});
	}

	// Google Docs/Sites: p[id^="ftnt"] with back-link a[href*="#ftnt_ref"]
	private tryGoogleDocs(element: Element, state: CollectState): void {
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting P elements whose id starts with "ftnt"; the exact id pattern
		// is filtered below.
		const gdocPairs: Array<{num: number, el: Element}> = [];
		const visitFootnotes = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)
					&& child.tagName.toLowerCase() === 'p'
					&& (child.id || '').startsWith('ftnt')) {
					const match = child.id.match(/^ftnt(\d+)$/);
					const number = match?.[1];
					if (number) gdocPairs.push({ num: parseInt(number), el: child });
				}
				visitFootnotes(child);
			}
		};
		visitFootnotes(element);

		if (gdocPairs.length < 2) return;

		gdocPairs.sort((a, b) => a.num - b.num);
		gdocPairs.forEach(({ num, el }) => {
			const originalId = `ftnt${num}`;
			if (state.processedIds.has(originalId)) return;

			const clone = el.cloneNode(true) as Element;
			// Local depth-first walk (clone excluded) finding the first descendant
			// anchor whose href contains a Google Docs backref fragment.
			const findBackref = (node: Node): Element | null => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child)) {
						if (child.tagName.toLowerCase() === 'a'
							&& (child.getAttribute('href') || '').includes('#ftnt_ref')) {
							return child;
						}
						const nested = findBackref(child);
						if (nested) return nested;
					}
				}
				return null;
			};
			findBackref(clone)?.remove();

			const contentDiv = element.ownerDocument.createElement('div');
			contentDiv.appendChild(clone);

			this.addFootnote(state, originalId, contentDiv, num);

			// Remove the paragraph and its wrapper div
			this.pendingRemovals.push(el);
			const parent = el.parentElement;
			if (parent && parent !== element && parent.tagName.toLowerCase() === 'div' && parent.children.length === 1) {
				this.pendingRemovals.push(parent);
			}
		});

		// Remove "Footnotes" heading preceding the first footnote
		const firstPair = gdocPairs[0];
		if (!firstPair) return;
		const firstEl = firstPair.el;
		const firstParent = firstEl.parentElement;
		const scanFrom = (firstParent && firstParent !== element && firstParent.tagName.toLowerCase() === 'div')
			? firstParent : firstEl;
		const prev = scanFrom.previousElementSibling;
		if (prev && /^h[1-6]$/.test(prev.tagName.toLowerCase()) && FOOTNOTE_SECTION_RE.test(prev.textContent?.trim() || '')) {
			this.pendingRemovals.push(prev);
		}
	}

	// Loose footnotes: trailing numbered paragraphs cross-referenced with inline <sup>N</sup> refs,
	// or a direct-child container whose child <p>s are all numbered paragraphs.
	private tryLooseFootnotes(element: Element, state: CollectState): void {
		const numbered = this.findLooseFootnoteParagraphs(element);
		if (!numbered) return;

		const { paragraphs, toRemove } = numbered;
		const toRemoveSet = new Set(toRemove);
		for (let i = 0; i < paragraphs.length; i++) {
			const paragraph = paragraphs[i];
			if (!paragraph) continue;
			const { num, el: defPara } = paragraph;
			const nextDef = paragraphs[i + 1]?.el ?? null;

			const contentDiv = this.stripMarkerAndWrap(defPara);
			let sibling: Element | null = defPara.nextElementSibling;
			while (sibling && sibling !== nextDef && toRemoveSet.has(sibling)) {
				contentDiv.appendChild(sibling.cloneNode(true));
				sibling = sibling.nextElementSibling;
			}

			this.addFootnote(state, String(num), contentDiv);
		}

		this.pendingRemovals.push(...toRemove);
	}

	// Class-based footnote paragraphs: <p class="footnote"><sup>N</sup>content...</p>.
	// The "footnote" class is a strong enough signal that we don't require cross-validation
	// or a minimum count, so even a single footnote is detected.
	private tryClassFootnote(element: Element, state: CollectState): void {
		const footnoteParagraphs: Array<{num: number; el: Element}> = [];
		// Local depth-first walk over descendants (root excluded) in document order,
		// matching P elements whose class attribute contains the exact token "footnote".
		const visit = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)
					&& child.tagName.toLowerCase() === 'p'
					&& child.classList?.contains('footnote')) {
					const num = this.parseFootnoteNum(child);
					if (num !== null) footnoteParagraphs.push({ num, el: child });
				}
				visit(child);
			}
		};
		visit(element);

		for (const { num, el: defPara } of footnoteParagraphs) {
			this.addFootnote(state, String(num), this.stripMarkerAndWrap(defPara));
		}
		this.pendingRemovals.push(...footnoteParagraphs.map(p => p.el));
	}

	// Labeled footnote sections: a container whose class/id contains "footnote" and
	// whose first heading matches FOOTNOTE_SECTION_RE (e.g. "Footnotes"). The heading
	// is a strong enough signal that even a single footnote is detected. Handles CSS
	// module hashes like "PostDetail__UQuRMa__footnotes".
	private tryLabeledSection(element: Element, state: CollectState): void {
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting DIV/SECTION/ASIDE containers without selector-engine scans.
		const containers: Element[] = [];
		const visitContainers = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					const tag = child.tagName.toLowerCase();
					if (tag === 'div' || tag === 'section' || tag === 'aside') {
						containers.push(child);
					}
				}
				visitContainers(child);
			}
		};
		visitContainers(element);

		// Local depth-first walk returning the first H1–H6 heading in document order.
		const findHeading = (node: Node): Element | null => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (/^h[1-6]$/.test(child.tagName.toLowerCase())) return child;
					const nested = findHeading(child);
					if (nested) return nested;
				}
			}
			return null;
		};

		for (const container of containers) {
			const className = getClassName(container);
			const id = container.id || '';
			if (!/footnote/i.test(className) && !/footnote/i.test(id)) continue;

			const heading = findHeading(container);
			if (!heading || !FOOTNOTE_SECTION_RE.test(heading.textContent?.trim() || '')) continue;

			// Definitions are either numbered paragraphs or an ordered list.
			if (!this.collectSectionParagraphs(container, state)
				&& !this.collectSectionList(container, state)) continue;

			this.pendingRemovals.push(container);
			break;
		}
	}

	// Several definitions packed into one block and separated by <br>, each segment
	// opening with a named anchor:
	//   <p><a name="one"><sup>1</sup></a> text… ↩<br><br><a name="two">…</p>
	// Anchor names must be targeted by inline numeric links, so ordinary <br>-separated
	// prose is not mistaken for footnotes.
	private tryBrSeparatedFootnotes(element: Element, state: CollectState): void {
		const linkedFragments = new Set<string>();
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting fragment anchors whose text is a numeric footnote marker.
		const visitAnchors = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (child.tagName.toLowerCase() === 'a'
						&& (child.getAttribute('href') || '').startsWith('#')
						&& FOOTNOTE_MARKER_RE.test(child.textContent?.trim() || '')) {
						const fragment = getHrefFragment(child);
						if (fragment) linkedFragments.add(fragment);
					}
					visitAnchors(child);
				}
			}
		};
		visitAnchors(element);
		if (linkedFragments.size < 2) return;

		// Local depth-first walk returning the first descendant BR (block itself
		// excluded) in document order.
		const hasDescendantBreak = (node: Node): boolean => {
			for (const child of Array.from(node.childNodes)) {
				if (!isElement(child)) continue;
				if (child.tagName.toLowerCase() === 'br') return true;
				if (hasDescendantBreak(child)) return true;
			}
			return false;
		};

		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting candidate P/DIV blocks.
		const blocks: Element[] = [];
		const visitBlocks = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					const tag = child.tagName.toLowerCase();
					if (tag === 'p' || tag === 'div') blocks.push(child);
					visitBlocks(child);
				}
			}
		};
		visitBlocks(element);

		for (const block of blocks) {
			if (!hasDescendantBreak(block)) continue;

			const defs: Array<{ id: string; nodes: Node[] }> = [];
			for (const nodes of this.splitOnBreaks(block)) {
				const anchor = this.leadingAnchor(nodes);
				if (!anchor) continue;
				const id = (anchor.getAttribute('name') || anchor.id || '').toLowerCase();
				if (!id || !linkedFragments.has(id)) continue;
				defs.push({ id, nodes: nodes.filter(n => n !== anchor) });
			}

			if (defs.length < 2) continue;

			defs.forEach(({ id, nodes }) => {
				const contentDiv = element.ownerDocument.createElement('div');
				nodes.forEach(node => contentDiv.appendChild(node.cloneNode(true)));
				this.removeBackrefs(contentDiv);
				this.trimLeadingWhitespace(contentDiv);
				this.addFootnote(state, id, contentDiv);
			});

			this.pendingRemovals.push(block);
			// Drop the divider that set the block off from the article body
			const prev = block.previousElementSibling;
			if (prev?.tagName.toLowerCase() === 'hr') this.pendingRemovals.push(prev);
			return;
		}
	}

	// Child nodes grouped into runs delimited by <br>. Consecutive breaks yield no
	// empty runs, so <br><br> reads as a single separator.
	private splitOnBreaks(block: Element): Node[][] {
		const segments: Node[][] = [];
		let current: Node[] = [];
		for (const node of Array.from(block.childNodes)) {
			if (isElement(node) && node.tagName.toLowerCase() === 'br') {
				if (current.length) segments.push(current);
				current = [];
			} else {
				current.push(node);
			}
		}
		if (current.length) segments.push(current);
		return segments;
	}

	// The anchor a segment opens with, ignoring leading whitespace. Returns null if
	// the segment starts with text or any other element.
	private leadingAnchor(nodes: Node[]): Element | null {
		for (const node of nodes) {
			if (isTextNode(node)) {
				if (node.textContent?.trim()) return null;
				continue;
			}
			if (!isElement(node)) continue;
			if (node.tagName.toLowerCase() !== 'a') return null;
			return node.hasAttribute('name') || node.id ? node : null;
		}
		return null;
	}

	// Section definitions as numbered paragraphs: <p><sup>N</sup> content…</p>,
	// with any following unnumbered siblings folded into the same footnote.
	private collectSectionParagraphs(container: Element, state: CollectState): boolean {
		const paragraphs: Array<{num: number; el: Element}> = [];
		// Local depth-first walk over descendants (container excluded) in document order,
		// collecting P elements without selector-engine scans.
		const visitParagraphs = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child) && child.tagName.toLowerCase() === 'p') {
					const num = this.parseFootnoteNum(child);
					if (num !== null) paragraphs.push({ num, el: child });
				}
				visitParagraphs(child);
			}
		};
		visitParagraphs(container);

		if (paragraphs.length === 0) return false;

		const numberedSet = new Set(paragraphs.map(p => p.el));
		for (const { num, el: defPara } of paragraphs) {
			const contentDiv = this.stripMarkerAndWrap(defPara);

			// Collect subsequent siblings until the next numbered paragraph
			let sibling = defPara.nextElementSibling;
			while (sibling && !numberedSet.has(sibling)) {
				if (sibling.textContent?.trim()) {
					contentDiv.appendChild(sibling.cloneNode(true));
				}
				this.pendingRemovals.push(sibling);
				sibling = sibling.nextElementSibling;
			}

			this.addFootnote(state, String(num), contentDiv);
			this.pendingRemovals.push(defPara);
		}

		return true;
	}

	// Section definitions as an ordered list, e.g. <h4>Footnotes</h4><ol><li id="footnote-1">…</li></ol>.
	// Items are numbered by position; the item id is kept so href-based inline refs still match.
	private collectSectionList(container: Element, state: CollectState): boolean {
		// Local depth-first walk over childNodes returning the first descendant OL
		// in document order (container itself excluded).
		const findFirstOl = (node: Node): Element | null => {
			for (const child of Array.from(node.childNodes)) {
				if (!isElement(child)) continue;
				if (child.tagName.toLowerCase() === 'ol') return child;
				const nested = findFirstOl(child);
				if (nested) return nested;
			}
			return null;
		};
		const list = findFirstOl(container);
		if (!list) return false;

		const items = Array.from(list.children)
			.filter(el => el.tagName.toLowerCase() === 'li');
		if (items.length === 0) return false;

		items.forEach((li, index) => {
			this.addFootnote(state, li.id.toLowerCase() || String(index + 1), cloneElement(li));
		});

		return true;
	}

	private trimLeadingWhitespace(parent: Element): void {
		const first = parent.firstChild;
		if (first?.nodeType === 3 && first.textContent) {
			first.textContent = first.textContent.replace(/^\s+/, '');
		}
	}

	private isBoldWrappedSup(el: Element): boolean {
		const tag = el.tagName?.toLowerCase();
		return (tag === 'b' || tag === 'strong') &&
			el.firstChild === el.firstElementChild &&
			el.firstElementChild?.tagName?.toLowerCase() === 'sup';
	}

	stripMarkerAndWrap(el: Element): Element {
		const contentDiv = el.ownerDocument.createElement('div');
		const clone = cloneElement(el);
		const marker = clone.firstElementChild;
		if (marker) {
			if (this.isBoldWrappedSup(marker)) {
				marker.firstElementChild?.remove();
				this.trimLeadingWhitespace(marker);
			} else {
				marker.remove();
				this.trimLeadingWhitespace(clone);
			}
		}
		contentDiv.appendChild(clone);
		return contentDiv;
	}

	parseFootnoteNum(el: Element): number | null {
		// Marker must be the very first child (no preceding text node)
		if (!el.firstChild) return null;
		let first = el.firstElementChild;
		if (!first || first !== el.firstChild) return null;
		let tag = first.tagName.toLowerCase();
		if (this.isBoldWrappedSup(first)) {
			const nested = first.firstElementChild;
			if (!nested) return null;
			first = nested;
			tag = 'sup';
		}
		if (tag !== 'sup' && tag !== 'strong') return null;
		const numText = first.textContent?.trim() || '';
		const num = parseInt(numText, 10);
		return !isNaN(num) && num >= 1 && String(num) === numText ? num : null;
	}

	crossValidate(element: Element, paragraphs: Array<{num: number; el: Element}>): boolean {
		const numberedNums = new Set(paragraphs.map(p => p.num));
		const matchedNums = new Set<number>();
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting SUP elements without selector-engine scans.
		const visitSups = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (child.tagName.toLowerCase() === 'sup') {
						this.checkSupMarker(child, paragraphs, numberedNums, matchedNums);
					}
					visitSups(child);
				}
			}
		};
		visitSups(element);
		return matchedNums.size >= 2;
	}

	// Examine one inline <sup> candidate: skip if it sits inside a footnote paragraph
	// or contains an anchor descendant (already standardized or linked), found via a
	// local depth-first walk over the sup's descendants (sup itself excluded).
	private checkSupMarker(
		sup: Element,
		paragraphs: Array<{num: number; el: Element}>,
		numberedNums: Set<number>,
		matchedNums: Set<number>
	): void {
		if (paragraphs.some(fn => fn.el.contains(sup))) return;
		const hasAnchor = (node: Node): boolean => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (child.tagName.toLowerCase() === 'a') return true;
					if (hasAnchor(child)) return true;
				}
			}
			return false;
		};
		if (hasAnchor(sup)) return; // already standardized or linked
		const text = sup.textContent?.trim() || '';
		const n = parseInt(text, 10);
		if (!isNaN(n) && n >= 1 && String(n) === text && numberedNums.has(n)) {
			matchedNums.add(n);
		}
	}

	findLooseFootnoteParagraphs(
		element: Element
	): { paragraphs: Array<{num: number; el: Element}>; toRemove: Element[] } | null {
		// Use parent of last <p> as scan container for nested layouts (e.g. Next.js)
		// Collect <p> elements in document order via childNodes DFS, excluding the root itself.
		const allPs: Element[] = [];
		const collect = (node: Element): void => {
			for (let i = 0; i < node.childNodes.length; i++) {
				const child = node.childNodes[i];
				if (!child || child.nodeType !== 1 /* Node.ELEMENT_NODE */) continue;
				const el = child as Element;
				if (el.tagName.toLowerCase() === 'p') allPs.push(el);
				collect(el);
			}
		};
		collect(element);
		const lastParagraph = allPs.length > 0 ? allPs[allPs.length - 1] : undefined;
		const container = lastParagraph?.parentElement ?? element;
		const children = Array.from(container.children);

		// Strategy 1: forward-scan after the last <hr>
		for (let i = children.length - 1; i >= 0; i--) {
			const divider = children[i];
			if (!divider || divider.tagName.toLowerCase() !== 'hr') continue;

			const paragraphs: Array<{num: number; el: Element}> = [];
			for (let j = i + 1; j < children.length; j++) {
				const child = children[j];
				if (!child) continue;
				const num = this.parseFootnoteNum(child);
				if (num !== null) paragraphs.push({ num, el: child });
			}

			if (paragraphs.length >= 2 && this.crossValidate(element, paragraphs)) {
				return { paragraphs, toRemove: children.slice(i) };
			}
			break; // only check the last <hr>
		}

		// Strategy 2: backward-scan for trailing numbered paragraphs
		const trailingNumbered: Array<{num: number; el: Element}> = [];
		let firstFootnoteIdx = -1;
		for (let i = children.length - 1; i >= 0; i--) {
			const child = children[i];
			if (!child) continue;
			const tag = child.tagName.toLowerCase();

			if (tag === 'p') {
				const num = this.parseFootnoteNum(child);
				if (num !== null) {
					trailingNumbered.unshift({ num, el: child });
					firstFootnoteIdx = i;
					continue;
				}
				break; // non-numbered paragraph — stop
			}

			if (tag === 'ul' || tag === 'ol' || tag === 'blockquote') continue;
			break; // any other element (heading, div, ...) — stop
		}

		if (trailingNumbered.length >= 2 && this.crossValidate(element, trailingNumbered)) {
			const toRemove: Element[] = children.slice(firstFootnoteIdx);

			const firstTrailing = trailingNumbered[0];
			if (!firstTrailing) return null;
			const prev = firstTrailing.el.previousElementSibling;
			if (prev) {
				const prevTag = prev.tagName.toLowerCase();
				if (/^h[1-6]$/.test(prevTag) && FOOTNOTE_SECTION_RE.test(prev.textContent?.trim() || '')) {
					toRemove.unshift(prev);
				}
			}

			return { paragraphs: trailingNumbered, toRemove };
		}

		// Strategy 3: catches footnotes followed by non-footnote trailing content,
		// or footnotes in a different container than the last <p>
		const halfParaIdx = Math.floor(allPs.length / 2);
		const scattered: Array<{num: number; el: Element}> = [];
		for (let i = halfParaIdx; i < allPs.length; i++) {
			const paragraph = allPs[i];
			if (!paragraph) continue;
			const num = this.parseFootnoteNum(paragraph);
			if (num !== null) scattered.push({ num, el: paragraph });
		}

		if (scattered.length >= 2 && this.crossValidate(element, scattered)) {
			return { paragraphs: scattered, toRemove: scattered.map(p => p.el) };
		}

		return null;
	}

	isBackrefLink(el: Element): boolean {
		if (el.tagName?.toLowerCase() !== 'a') return false;
		const text = el.textContent?.trim().replace(/\uFE0E|\uFE0F/g, '') || '';
		if (BACKREF_SYMBOLS_RE.test(text) || !!el.classList?.contains('footnote-backref')) return true;
		// MediaWiki multi-ref backrefs: <a href="#cite_ref-...">3.0</a>
		const href = el.getAttribute('href') || '';
		return CITE_REF_RE.test(href);
	}

	// Remove all descendant elements matching FOOTNOTE_LIST_SELECTORS via an explicit
	// childNodes DFS (root excluded), preserving document order. Candidates are tested
	// with Element.matches and removed from a static snapshot so mutations during
	// removal can't affect traversal.
	private removeFootnoteLists(element: Element): void {
		const candidates: Element[] = [];
		const visit = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					candidates.push(child);
				}
				visit(child);
			}
		};
		visit(element);
		candidates.forEach(candidate => {
			if (candidate.matches(FOOTNOTE_LIST_SELECTORS)) candidate.remove();
		});
	}

	removeBackrefs(el: Element): void {
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting anchors before any mutation so removals can't affect traversal.
		const anchors: Element[] = [];
		const visit = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child) && child.tagName.toLowerCase() === 'a') {
					anchors.push(child);
				}
				visit(child);
			}
		};
		visit(el);
		anchors.forEach(a => {
			if (this.isBackrefLink(a)) {
				// Remove the wrapping <sup> if it only contained this link
				const parent = a.parentElement;
				if (parent?.tagName?.toLowerCase() === 'sup' && parent.children.length === 1) {
					parent.remove();
				} else {
					a.remove();
				}
			}
		});
		// Trim leading backref text nodes (e.g. bare "^" before numbered multi-ref links)
		while (el.firstChild && el.firstChild.nodeType === 3) {
			const text = el.firstChild.textContent;
			if (text && /^[\s\^,.;]*$/.test(text) && text.includes('^')) {
				el.firstChild.remove();
			} else {
				break;
			}
		}
		// Trim whitespace left where the backref was. Punctuation is kept — a lone "."
		// before the backref ends the footnote's last sentence, it isn't residue.
		while (el.lastChild && el.lastChild.nodeType === 3) {
			const text = el.lastChild.textContent || '';
			if (/^\s*$/.test(text)) {
				el.lastChild.remove();
			} else {
				break;
			}
		}
	}

	getChildAnchorId(el: Element): string {
		// Local depth-first walk over descendants (el excluded) in document order,
		// returning the first anchor that has an id or name. No selector-engine scans.
		const findAnchor = (node: Node): Element | null => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					const isAnchor = child.tagName.toLowerCase() === 'a';
					if (isAnchor && (child.id || child.getAttribute('name'))) return child;
					const nested = findAnchor(child);
					if (nested) return nested;
				}
			}
			return null;
		};
		const anchor = findAnchor(el);
		if (!anchor) return '';
		return (anchor.id || anchor.getAttribute('name') || '').toLowerCase();
	}

	// Extract the footnote id and content element from a generic <li>/<div role=listitem>.
	// Handles Science .citations, Arxiv bib.bib*, fn:*, fn*, Nature data-counter, MediaWiki cite_note.
	private extractListItemIdAndContent(li: Element): { id: string; content: Element } {
		// Local depth-first walk over descendants (li excluded) in document order,
		// returning the first element with class "citations", without selector-engine scans.
		const findCitationsDiv = (node: Node): Element | null => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					if (child.classList?.contains('citations')) return child;
					const nested = findCitationsDiv(child);
					if (nested) return nested;
				}
			}
			return null;
		};
		const citationsDiv = findCitationsDiv(li);
		if (citationsDiv?.id?.toLowerCase().startsWith('r')) {
			// Local depth-first walk over descendants (citationsDiv excluded) in
			// document order, returning the first element with class "citation-content".
			const findCitationContent = (node: Node): Element | null => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child)) {
						if (child.classList?.contains('citation-content')) return child;
						const nested = findCitationContent(child);
						if (nested) return nested;
					}
				}
				return null;
			};
			return {
				id: citationsDiv.id.toLowerCase(),
				content: findCitationContent(citationsDiv) || citationsDiv,
			};
		}

		const rawId = (li.id || '').toLowerCase();
		// Order matters: `fn:` must precede `fn`, else `fn:3` would strip to `:3`.
		for (const prefix of ['bib.bib', 'fn:', 'fn']) {
			if (rawId.startsWith(prefix)) return { id: rawId.slice(prefix.length), content: li };
		}
		if (li.hasAttribute('data-counter')) {
			const id = (li.getAttribute('data-counter') || '').replace(/\.$/, '').toLowerCase();
			return { id, content: li };
		}
		const match = rawId.split('/').pop()?.match(/cite_note-(.+)/);
		return { id: match?.[1] || rawId, content: li };
	}

	findMatchingFootnoteElements(container: Element, fragmentSet: Set<string>): Array<{el: Element, id: string}> {
		const results: Array<{el: Element, id: string}> = [];
		const seen = new Set<string>();
		// Local depth-first walk over descendants (container excluded) in document order,
		// collecting LI/P/DIV candidates without selector-engine scans.
		const candidates: Element[] = [];
		const visit = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (isElement(child)) {
					const tag = child.tagName.toLowerCase();
					if (tag === 'li' || tag === 'p' || tag === 'div') {
						candidates.push(child);
					}
					visit(child);
				}
			}
		};
		visit(container);
		for (const el of candidates) {
			let id = '';
			if (el.id && fragmentSet.has(el.id.toLowerCase())) {
				id = el.id.toLowerCase();
			} else if (!el.id) {
				const anchorId = this.getChildAnchorId(el);
				if (anchorId && fragmentSet.has(anchorId)) id = anchorId;
			}
			if (id && !seen.has(id)) {
				results.push({ el, id });
				seen.add(id);
			}
		}
		return results;
	}

	replaceContainerPreservingText(container: Element, footnoteRef: Element): void {
		let directText = '';
		let hasChildElements = false;
		for (const node of container.childNodes) {
			if (isTextNode(node)) directText += node.textContent || '';
			else if (isElement(node)) hasChildElements = true;
		}
		directText = directText.trim();

		if (directText && hasChildElements) {
			const fragment = container.ownerDocument.createDocumentFragment();
			fragment.appendChild(container.ownerDocument.createTextNode(directText));
			fragment.appendChild(footnoteRef);
			container.replaceWith(fragment);
		} else {
			container.replaceWith(footnoteRef);
		}
	}

	findOuterFootnoteContainer(el: Element): Element {
		let current = el;
		let parent = el.parentElement;

		while (parent) {
			const tag = parent.tagName.toLowerCase();
			if (tag !== 'span' && tag !== 'sup') break;

			// Don't walk into spans that contain substantial non-footnote content
			if (tag === 'span') {
				let hasNonFootnoteContent = false;
				for (const child of parent.childNodes) {
					if (child === current) continue;
					if (isTextNode(child) && child.textContent?.trim()) {
						hasNonFootnoteContent = true;
						break;
					}
					if (isElement(child) && child.tagName.toLowerCase() !== 'sup') {
						hasNonFootnoteContent = true;
						break;
					}
				}
				if (hasNonFootnoteContent) break;
			}
			current = parent;
			parent = parent.parentElement;
		}

		return current;
	}

	createFootnoteReference(footnoteNumber: string, refId: string): HTMLElement {
		const sup = this.doc.createElement('sup');
		sup.id = refId;
		const link = this.doc.createElement('a');
		link.href = `#fn:${footnoteNumber}`;
		link.textContent = footnoteNumber;
		sup.appendChild(link);
		return sup;
	}

	// Tufte-style and inline sidenotes embedded in text
	collectInlineSidenotes(element: Element): FootnoteCollection {
		const footnotes: FootnoteCollection = {};
		const tagIs = (el: Element, tag: string) => el.tagName.toLowerCase() === tag;
		const hasClass = (el: Element, cls: string) => !!el.classList?.contains(cls);
		// Local depth-first walk over descendants (root excluded) in document order,
		// collecting elements that pass the given predicate without selector-engine scans.
		const collectAll = (root: Node, pred: (el: Element) => boolean): Element[] => {
			const out: Element[] = [];
			const visit = (node: Node): void => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child)) {
						if (pred(child)) out.push(child);
						visit(child);
					}
				}
			};
			visit(root);
			return out;
		};
		// Local depth-first walk returning the first descendant (root excluded)
		// matching the predicate, in document order.
		const findFirst = (root: Node, pred: (el: Element) => boolean): Element | null => {
			for (const child of Array.from(root.childNodes)) {
				if (isElement(child)) {
					if (pred(child)) return child;
					const nested = findFirst(child, pred);
					if (nested) return nested;
				}
			}
			return null;
		};
		const containers = collectAll(element, el =>
			tagIs(el, 'span')
			&& (hasClass(el, 'footnote-container') || hasClass(el, 'sidenote-container') || hasClass(el, 'inline-footnote'))
		);

		if (containers.length === 0) {
			// Org Mode CSS sidenotes: label.footref + input.footref-toggle + span.sidenote
			const footrefs = collectAll(element, el => tagIs(el, 'label') && hasClass(el, 'footref'));
			if (footrefs.length > 0) {
				let footnoteCount = 1;
				footrefs.forEach(label => {
					// Find the sidenote that follows this label (possibly with input in between)
					let sibling = label.nextElementSibling;
					if (sibling?.tagName === 'INPUT' && sibling.classList?.contains('footref-toggle')) {
						sibling = sibling.nextElementSibling;
					}
					if (!sibling || sibling.tagName !== 'SPAN' || !sibling.classList?.contains('sidenote')) return;

					const content = cloneElement(sibling);
					// Remove the leading sup number from the sidenote content
					const leadingSup = findFirst(content, el => tagIs(el, 'sup'));
					if (leadingSup && content.firstChild === leadingSup) {
						leadingSup.remove();
					}

					footnotes[footnoteCount] = {
						content: content,
						originalId: String(footnoteCount),
						refs: [`fnref:${footnoteCount}`]
					};

					// Replace label + input + sidenote with a footnote reference
					const ref = this.createFootnoteReference(String(footnoteCount), `fnref:${footnoteCount}`);
					const inputEl = label.nextElementSibling;
					if (inputEl?.tagName === 'INPUT' && inputEl.classList?.contains('footref-toggle')) {
						inputEl.remove();
					}
					sibling.remove();
					label.replaceWith(ref);

					footnoteCount++;
				});

				// Remove the footer that duplicates these sidenotes (Org Mode footdef list)
				for (const footer of collectAll(element, el => tagIs(el, 'footer'))) {
					if (findFirst(footer, el => hasClass(el, 'footdef'))) {
						footer.remove();
					}
				}

				return footnotes;
			}

			// Remove standalone sidenotes that duplicate the formal footnote list
			for (const sidenote of collectAll(element, el => tagIs(el, 'span') && hasClass(el, 'sidenote'))) {
				sidenote.remove();
			}
			return footnotes;
		}

		let footnoteCount = 1;
		containers.forEach(container => {
			const content = findFirst(container, el => tagIs(el, 'span')
				&& (hasClass(el, 'footnote') || hasClass(el, 'sidenote') || hasClass(el, 'footnoteContent')));
			if (!content) return;

			footnotes[footnoteCount] = {
				content: cloneElement(content),
				originalId: String(footnoteCount),
				refs: [`fnref:${footnoteCount}`]
			};

			const ref = this.createFootnoteReference(String(footnoteCount), `fnref:${footnoteCount}`);
			container.replaceWith(ref);

			footnoteCount++;
		});

		return footnotes;
	}

	// Sidenotes rendered in a separate column/container
	collectSidenotesColumn(element: Element): FootnoteCollection {
		const footnotes: FootnoteCollection = {};

		// Stage-owned, root-scoped traversal — no selector-engine scans.
		const hasToken = (el: Element, token: string) =>
			el.classList?.contains(token) ?? false;

		// Collect all element descendants of root in document (preorder) order.
		const collectDescendants = (root: Element, out: Element[]) => {
			for (const child of Array.from(root.childNodes)) {
				if (!isElement(child)) continue;
				out.push(child);
				collectDescendants(child, out);
			}
		};

		const collectSidenotes = (column: Element): Element[] => {
			const all: Element[] = [];
			collectDescendants(column, all);
			return all.filter(el => hasToken(el, 'sidenote') && !!el.id);
		};

		// First .sidenote__id in document/preorder order within the sidenote subtree.
		const findFirstSidenoteId = (sidenote: Element): Element | undefined => {
			const queue: Element[] = [sidenote];
			while (queue.length > 0) {
				const current = queue.shift();
				if (!current) continue;
				for (const child of Array.from(current.childNodes)) {
					if (!isElement(child)) continue;
					if (hasToken(child, 'sidenote__id')) return child;
					queue.push(child);
				}
			}
			return undefined;
		};

		const rootDescendants: Element[] = [];
		collectDescendants(element, rootDescendants);
		let columns = rootDescendants.filter(el => hasToken(el, 'sidenotes-column'));

		// Sidenote columns are often siblings of an ancestor
		// (e.g. <div class="wrapper"><article>…</article><aside class="sidenotes-column">)
		if (columns.length === 0) {
			let ancestor = element.parentElement;
			for (let i = 0; i < 3 && ancestor && columns.length === 0; i++) {
				// :scope > semantics — direct children only, no deeper descendants.
				columns = Array.from(ancestor.childNodes).filter(
					node => isElement(node) && hasToken(node, 'sidenotes-column')
				) as Element[];
				ancestor = ancestor.parentElement;
			}
		}
		if (columns.length === 0) return footnotes;

		let footnoteCount = 1;
		columns.forEach(column => {
			const sidenotes = collectSidenotes(column);
			sidenotes.forEach(sidenote => {
				const id = sidenote.id;
				if (!id) return;

				const idSpan = findFirstSidenoteId(sidenote);
				const num = idSpan?.textContent?.replace(/\D/g, '');
				const footnoteNumber = num ? parseInt(num, 10) : footnoteCount;

				const contentDiv = this.doc.createElement('div');
				Array.from(sidenote.childNodes).forEach(node => {
					if (isElement(node)) {
						if (node.classList?.contains('sidenote__id')) return;
						if (node.classList?.contains('sidenote__label')) return;
						if (node.classList?.contains('sn-backref')) return;
					}
					contentDiv.appendChild(node.cloneNode(true));
				});

				this.removeBackrefs(contentDiv);

				footnotes[footnoteNumber] = {
					content: contentDiv,
					originalId: id.toLowerCase(),
					refs: []
				};
				footnoteCount++;
			});

			column.remove();
		});

		return footnotes;
	}

	// Footnotes in asides with numbered ordered lists
	collectAsideFootnotes(element: Element): FootnoteCollection {
		const footnotes: FootnoteCollection = {};

		const matchesTag = (el: Element, tag: string): boolean => el.localName.toLowerCase() === tag;

		// Local, root-scoped preorder walk (no selector engine).
		const collectOls = (root: Element): Element[] => {
			const found: Element[] = [];
			const walk = (parent: Element): void => {
				const children = parent.childNodes;
				for (let i = 0; i < children.length; i++) {
					const child = children[i];
				if (!child || child.nodeType !== 1) continue;
				const el = child as Element;
				if (matchesTag(el, 'aside')) {
					// Direct child `ol` with a `start` attribute.
					const asideChildren = el.childNodes;
					for (let j = 0; j < asideChildren.length; j++) {
						const c = asideChildren[j];
					if (!c || c.nodeType !== 1) continue;
						const ce = c as Element;
						if (matchesTag(ce, 'ol') && ce.hasAttribute('start')) {
							found.push(ce);
						}
					}
				}
				// Keep descending even into asides (descendant semantics of `aside > ol[start]` under `element`).
				walk(el);
			}
			};
			walk(root);
			return found;
		};

		const collectDescendantLis = (root: Element): Element[] => {
			const found: Element[] = [];
			const walk = (parent: Element): void => {
				const children = parent.childNodes;
				for (let i = 0; i < children.length; i++) {
					const child = children[i];
					if (!child || child.nodeType !== 1) continue;
					const el = child as Element;
					if (matchesTag(el, 'li')) {
						found.push(el);
					}
					walk(el);
				}
			};
			walk(root);
			return found;
		};

		const ols = collectOls(element);
		if (ols.length === 0) return footnotes;

		ols.forEach(ol => {
			const aside = ol.parentElement;
			if (!aside) return;
			const footnoteNumber = parseInt(ol.getAttribute('start') || '', 10);
			if (isNaN(footnoteNumber) || footnoteNumber < 1) return;

			const items = collectDescendantLis(ol);
			if (items.length === 0) return;

			const contentDiv = this.doc.createElement('div');
			if (items.length === 1) {
				const item = items[0];
				if (!item) return;
				transferContent(cloneElement(item), contentDiv);
			} else {
				items.forEach(li => {
					const p = this.doc.createElement('p');
					transferContent(cloneElement(li), p);
					contentDiv.appendChild(p);
				});
			}

			footnotes[footnoteNumber] = {
				content: contentDiv,
				originalId: String(footnoteNumber),
				refs: []
			};

			aside.remove();
		});

		return footnotes;
	}

	// Hidden aside footnotes linked by data-definition attribute
	// Pattern: <span data-definition="id"><a href="#">*</a></span>
	//          <aside style="display:none" id="id">content</aside>
	collectHiddenAsideFootnotes(element: Element): FootnoteCollection {
		const footnotes: FootnoteCollection = {};

		const refs: Element[] = [];
		const asideMap = new Map<string, Element>();

		const collect = (node: Node): void => {
			for (const child of Array.from(node.childNodes)) {
				if (child.nodeType === 1) {
					const el = child as Element;
					if (el.nodeName.toLowerCase() === 'span' && el.hasAttribute('data-definition')) {
						refs.push(el);
					}
					const idAttr = el.nodeName.toLowerCase() === 'aside' ? el.getAttribute('id') : null;
					if (idAttr !== null) {
						asideMap.set(idAttr, el);
					}
					collect(el);
				}
			}
		};
		collect(element);

		if (refs.length === 0) return footnotes;

		let footnoteCount = 1;

		refs.forEach(ref => {
			const defId = ref.getAttribute('data-definition');
			if (!defId) return;

			const aside = asideMap.get(defId);
			if (!aside) return;

			const contentDiv = this.doc.createElement('div');
			transferContent(aside, contentDiv);
			aside.remove();

			const footnoteNumber = String(footnoteCount);
			const refId = `fnref:${footnoteNumber}`;
			footnotes[footnoteCount] = {
				content: contentDiv,
				originalId: defId.toLowerCase(),
				refs: [refId]
			};

			ref.replaceWith(this.createFootnoteReference(footnoteNumber, refId));
			footnoteCount++;
		});

		return footnotes;
	}

	standardizeFootnotes(element: Element): void {
		const sidenotes = this.collectInlineSidenotes(element);
		const footnotes = this.collectHiddenAsideFootnotes(element);
		this.mergeFootnotes(footnotes, this.collectFootnotes(element));
		this.mergeFootnotes(footnotes, this.collectSidenotesColumn(element));
		this.mergeFootnotes(footnotes, this.collectAsideFootnotes(element));

		// Local selector-equivalent scans: depth-first walks over childNodes
		// (root excluded, document order, static snapshot via Array.from).
		const collectMatches = (root: Node, selector: string): Element[] => {
			const out: Element[] = [];
			const visit = (node: Node): void => {
				for (const child of Array.from(node.childNodes)) {
					if (isElement(child) && child.matches(selector)) out.push(child);
					visit(child);
				}
			};
			visit(root);
			return out;
		};
		// Local parentElement ancestor walk (self included) replacing closest(),
		// testing each ancestor with the given predicate.
		const hasAncestor = (start: Element, pred: (el: Element) => boolean): boolean => {
			let current: Element | null = start;
			while (current) {
				if (pred(current)) return true;
				current = current.parentElement;
			}
			return false;
		};

		const footnoteInlineReferences = collectMatches(element, FOOTNOTE_INLINE_REFERENCES);
		const supGroups = new Map<Element, Array<{ footnoteNumber: string; refId: string }>>();

		const footnotesByOriginalId = new Map<string, [string, FootnoteData]>();
		Object.entries(footnotes).forEach(([num, data]) => {
			footnotesByOriginalId.set(data.originalId.toLowerCase(), [num, data]);
		});

		footnoteInlineReferences.forEach(el => {
			if (!el || !el.parentNode) return;

			if (!el.textContent?.trim()) return;

			// Arxiv — multi-citation groups (e.g. [35, 2, 5]) are handled specially because
			// one element can expand into several refs.
			if (el.matches('cite.ltx_cite')) {
				const refs: Element[] = [];
				// Local depth-first walk over the cite's descendants (cite excluded)
				// in document order, collecting anchors without selector-engine scans.
				collectMatches(el, 'a').forEach(link => {
					const href = link.getAttribute('href');
					if (!href) return;
					const match = href.split('/').pop()?.match(/bib\.bib(\d+)/);
					const matchedId = match?.[1];
					if (!matchedId) return;
					const entry = footnotesByOriginalId.get(matchedId.toLowerCase());
					if (!entry) return;
					const [fnNum, fnData] = entry;
					const refId = this.makeRefId(fnNum, fnData.refs.length);
					fnData.refs.push(refId);
					refs.push(this.createFootnoteReference(fnNum, refId));
				});
				if (refs.length > 0) {
					const container = this.findOuterFootnoteContainer(el);
					const fragment = el.ownerDocument.createDocumentFragment();
					refs.forEach((ref, i) => {
						if (i > 0) fragment.appendChild(el.ownerDocument.createTextNode(' '));
						fragment.appendChild(ref);
					});
					container.replaceWith(fragment);
				}
				return;
			}

			let footnoteId = '';
			for (const { selector, extract } of INLINE_REF_EXTRACTORS) {
				if (el.matches(selector)) {
					footnoteId = extract(el);
					break;
				}
			}
			if (!footnoteId) {
				// Fallback: use the href fragment when no selector matched.
				const href = el.getAttribute('href');
				if (href) footnoteId = href.replace(/^[#]/, '').toLowerCase();
			}

			if (footnoteId) {
				const footnoteEntry = footnotesByOriginalId.get(footnoteId.toLowerCase());

				if (footnoteEntry) {
					const [footnoteNumber, footnoteData] = footnoteEntry;
					const container = this.findOuterFootnoteContainer(el);
					const isSup = container.tagName.toLowerCase() === 'sup';

					// Dedupe: when an outer sup and its inner anchor both match the same footnote,
					// keep only the first reference.
					if (isSup && supGroups.get(container)?.some(r => r.footnoteNumber === footnoteNumber)) {
						return;
					}

					const refId = this.makeRefId(footnoteNumber, footnoteData.refs.length);
					footnoteData.refs.push(refId);

					if (isSup) {
						const refs = supGroups.get(container) ?? [];
						refs.push({ footnoteNumber, refId });
						supGroups.set(container, refs);
					} else {
						this.replaceContainerPreservingText(container, this.createFootnoteReference(footnoteNumber, refId));
					}
				}
			}
		});

		// Fallback: match remaining unmatched footnotes
		const unmatchedFootnotes = Object.entries(footnotes).filter(
			([_, data]) => data.refs.length === 0
		);

		if (unmatchedFootnotes.length > 0) {
			const footnoteIdMap = new Map<string, [string, FootnoteData]>();
			const footnoteNumMap = new Map<string, [string, FootnoteData]>();
			unmatchedFootnotes.forEach(([num, data]) => {
				footnoteIdMap.set(data.originalId, [num, data]);
				footnoteNumMap.set(num, [num, data]);
			});

			const isInsideFootnotes = (el: Element) =>
				hasAncestor(el, a => a.id.startsWith('fnref:')) ||
				hasAncestor(el, a => a.id === 'footnotes') ||
				this.pendingRemovals.some(g => g.contains(el));

			const assignRef = (el: Element, entry: [string, FootnoteData]) => {
				const [footnoteNumber, footnoteData] = entry;
				const refId = this.makeRefId(footnoteNumber, footnoteData.refs.length);
				footnoteData.refs.push(refId);
				const container = this.findOuterFootnoteContainer(el);
				this.replaceContainerPreservingText(container, this.createFootnoteReference(footnoteNumber, refId));
			};

			// Pass 1: Match by fragment link. Local depth-first walk over
			// descendants (root excluded) in document order.
			collectMatches(element, 'a[href*="#"]').forEach(link => {
				if (!link.parentNode || isInsideFootnotes(link)) return;
				const fragment = getHrefFragment(link);
				if (!fragment) return;
				const entry = footnoteIdMap.get(fragment);
				if (!entry) return;
				const text = link.textContent?.trim() || '';
				if (!FOOTNOTE_MARKER_RE.test(text)) return;
				assignRef(link, entry);
			});

			// Pass 2: Match sup/span elements with numeric text
			const hasUnmatched = Object.values(footnotes).some(d => d.refs.length === 0);
			if (hasUnmatched) {
				collectMatches(element, 'sup, span.footnote-ref').forEach(el => {
					if (!el.parentNode || el.id?.startsWith('fnref:') || hasAncestor(el, a => a.id === 'footnotes')) return;
					const match = (el.textContent?.trim() || '').match(FOOTNOTE_MARKER_RE);
					const matchedId = match?.[1];
					if (!matchedId) return;
					const entry = footnoteNumMap.get(matchedId) || footnoteIdMap.get(matchedId);
					if (!entry || entry[1].refs.length > 0) return;
					assignRef(el, entry);
				});
			}
		}

		supGroups.forEach((refs, container) => {
			const fragment = this.doc.createDocumentFragment();
			refs.forEach(({ footnoteNumber, refId }) => {
				fragment.appendChild(this.createFootnoteReference(footnoteNumber, refId));
			});
			container.replaceWith(fragment);
		});

		const newList = this.doc.createElement('div');
		newList.id = 'footnotes';
		const orderedList = this.doc.createElement('ol');
		const allFootnotes = { ...sidenotes, ...footnotes };

		Object.entries(allFootnotes).forEach(([number, data]) => {
			orderedList.appendChild(this.createFootnoteItem(parseInt(number), data.content, data.refs));
		});

		this.removeFootnoteLists(element);
		this.pendingRemovals.forEach(el => { if (el.parentNode) el.remove(); });

		removeOrphanedDividers(element);

		if (orderedList.children.length > 0) {
			newList.appendChild(orderedList);
			element.appendChild(newList);
		}
	}
}

// A footnote section produced by a previous standardizeFootnotes pass:
// div#footnotes > ol > li.footnote#fn:N. Recognizing the exact canonical
// shape keeps first-pass sources (e.g. pages using their own #footnotes id)
// fail-closed unless the whole subtree is already in canonical form.
function isCanonicalFootnoteSection(el: Element): boolean {
	if (el.id !== 'footnotes' || el.tagName.toLowerCase() !== 'div') return false;
	const children = Array.from(el.children);
	if (children.length !== 1) return false;
	const list = children[0];
	if (!list || list.tagName.toLowerCase() !== 'ol' || list.children.length === 0) {
		return false;
	}
	return Array.from(list.children).every(li =>
		li.tagName.toLowerCase() === 'li'
		&& li.classList?.contains('footnote')
		&& /^fn:\d+$/.test(li.id));
}

// An inline reference already rewritten to the canonical
// <sup id="fnref:N[-K]"><a href="#fn:N">N</a></sup> form.
function isCanonicalInlineReference(el: Element): boolean {
	if (el.tagName.toLowerCase() !== 'sup' || !/^fnref:\d+(-\d+)?$/.test(el.id)) return false;
	const children = Array.from(el.children);
	if (children.length !== 1) return false;
	const link = children[0];
	return !!link
		&& link.tagName.toLowerCase() === 'a'
		&& /^#fn:\d+$/.test(link.getAttribute('href') || '');
}

// RFC-6201 Story C residual: true when the subtree is entirely the output of a
// previous standardizeFootnotes pass — one canonical footnote section and no
// remaining non-canonical footnote lists or inline references. Depth-first
// childNodes walks (root excluded, document order); no selector engine against
// the live document beyond Element.matches over the collected snapshot.
function isAlreadyStandardized(element: Element): boolean {
	const canonicalSections: Element[] = [];
	const lists: Element[] = [];
	const inlineRefs: Element[] = [];
	const visit = (node: Node): void => {
		for (const child of Array.from(node.childNodes)) {
			if (!isElement(child)) continue;
			if (isCanonicalFootnoteSection(child)) canonicalSections.push(child);
			if (child.matches(FOOTNOTE_LIST_SELECTORS)) lists.push(child);
			if (child.matches(FOOTNOTE_INLINE_REFERENCES)) inlineRefs.push(child);
			visit(child);
		}
	};
	visit(element);
	const section = canonicalSections[0];
	if (!section) return false;
	// Any other footnote list outside the canonical section means there are
	// unconsumed sources — run the full pass.
	if (lists.some(list => !section.contains(list))) return false;
	// Any non-canonical inline reference outside the canonical section must be
	// rewritten by the full pass (canonical backrefs live inside the section,
	// and the inner anchors of canonical refs sit inside their sup).
	const isInsideCanonicalSup = (el: Element): boolean => {
		let current: Element | null = el.parentElement;
		while (current && current !== element) {
			if (isCanonicalInlineReference(current)) return true;
			current = current.parentElement;
		}
		return false;
	};
	return inlineRefs.every(ref =>
		section.contains(ref)
		|| isCanonicalInlineReference(ref)
		|| isInsideCanonicalSup(ref));
}

export function standardizeFootnotes(element: Element): number {
	const doc = element.ownerDocument;
	if (!doc) {
		// No document available
		return 0;
	}

	// Idempotency guard: a subtree already standardized by a previous pass is
	// left untouched — no re-collection, re-appending, or rewriting.
	if (isAlreadyStandardized(element)) return 0;

	const before = element.innerHTML;
	const handler = new FootnoteHandler(doc);
	handler.standardizeFootnotes(element);
	return element.innerHTML === before ? 0 : 1;
}
