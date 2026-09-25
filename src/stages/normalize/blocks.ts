import { ALLOWED_ATTRIBUTES } from '../../constants';
import { transferContent } from '../../utils/dom';

/**
 * RFC-6201 Story C — role-based block/list standardization rules.
 *
 * Migrated verbatim from `src/standardize.ts` as part of the normalize-stage
 * boundary move. Behavior, ordering, and DOM operations are unchanged; this
 * module owns the rules that convert ARIA-role block markup
 * (`div[data-testid^="paragraph"]`, `div[role="paragraph"]`,
 * `div[role="list"]`, `div[role="listitem"]`) into semantic HTML.
 */
export interface StandardizationRule {
	selector: string;
	element: string;
	/** Cheap querySelector guard — skip the full selector scan if this returns null */
	fastCheck?: string;
	transform?: (el: Element, doc: Document) => Element;
}

// --- Module-private descendant traversal helpers (RFC-6201 Story C) ---
// These replace the querySelector/querySelectorAll calls that previously lived
// inside the transforms below, preserving querySelector semantics:
// - only strict descendants match (the root itself is never considered);
// - results follow DFS document order;
// - callers collect a snapshot before mutating the tree.

const isDiv = (el: Element): boolean => el.localName === 'div';
const isRoleParagraph = (el: Element): boolean =>
	isDiv(el) && el.getAttribute('role') === 'paragraph';
const isRoleList = (el: Element): boolean =>
	isDiv(el) && el.getAttribute('role') === 'list';
const isRoleListItem = (el: Element): boolean =>
	isDiv(el) && el.getAttribute('role') === 'listitem';
const hasContentClass = (el: Element): boolean => el.classList.contains('content');
const hasLabelClass = (el: Element): boolean => el.classList.contains('label');

/** Collect strict descendants of `root` matching `predicate`, in document order. */
function descendantsWhere(root: Element, predicate: (el: Element) => boolean): Element[] {
	const result: Element[] = [];
	const visit = (parent: Element): void => {
		for (const child of Array.from(parent.childNodes)) {
			if (child.nodeType === 1) {
				const childEl = child as Element;
				if (predicate(childEl)) result.push(childEl);
				visit(childEl);
			}
		}
	};
	visit(root);
	return result;
}

/** First strict descendant of `root` matching `predicate` in document order, or null. */
function firstDescendant(root: Element, predicate: (el: Element) => boolean): Element | null {
	for (const child of Array.from(root.childNodes)) {
		if (child.nodeType !== 1) continue;
		const childEl = child as Element;
		if (predicate(childEl)) return childEl;
		const found = firstDescendant(childEl, predicate);
		if (found) return found;
	}
	return null;
}

/** Whether any strict ancestor of `start` below `root` matches `predicate`. */
function hasAncestorWhere(
	start: Element,
	root: Element,
	predicate: (el: Element) => boolean
): boolean {
	for (let parent = start.parentElement; parent && parent !== root; parent = parent.parentElement) {
		if (predicate(parent)) return true;
	}
	return false;
}

/** First `.label` that is a strict descendant of a role=listitem below `root`. */
function findListItemLabel(root: Element): Element | null {
	return firstDescendant(root, el => hasLabelClass(el) && hasAncestorWhere(el, root, isRoleListItem));
}

/** Replace every role=paragraph descendant of `content` with a `p` transfer. */
function convertParagraphDivs(content: Element, doc: Document): void {
	for (const div of descendantsWhere(content, isRoleParagraph)) {
		const p = doc.createElement('p');
		transferContent(div, p);
		div.replaceWith(p);
	}
}

export const blockRules: StandardizationRule[] = [
	// Convert divs with paragraph role to actual paragraphs
	{
		selector: 'div[data-testid^="paragraph"], div[role="paragraph"]',
		element: 'p',
		transform: (el: Element, doc: Document): Element => {
			const p = doc.createElement('p');

			transferContent(el, p);

			// Copy allowed attributes
			Array.from(el.attributes).forEach(attr => {
				if (ALLOWED_ATTRIBUTES.has(attr.name)) {
					p.setAttribute(attr.name, attr.value);
				}
			});

			return p;
		}
	},
	// Convert divs with list roles to actual lists
	{
		selector: 'div[role="list"]',
		element: 'ul',
		// Custom handler for list type detection and transformation
		transform: (el: Element, doc: Document): Element => {
			// First determine if this is an ordered list
			const firstItem = findListItemLabel(el);
			const label = firstItem?.textContent?.trim() || '';
			const isOrdered = label.match(/^\d+\)/);

			// Create the appropriate list type
			const list = doc.createElement(isOrdered ? 'ol' : 'ul');

			// Process each list item (snapshot before mutating)
			const items = descendantsWhere(el, isRoleListItem);
			items.forEach(item => {
				const li = doc.createElement('li');
				const content = firstDescendant(item, hasContentClass);

				if (content) {
					// Convert any paragraph divs inside content
					convertParagraphDivs(content, doc);

					// Convert any nested lists recursively (collected in old order)
					const nestedLists = descendantsWhere(content, isRoleList);
					nestedLists.forEach(nestedList => {
						const firstNestedItem = findListItemLabel(nestedList);
						const nestedLabel = firstNestedItem?.textContent?.trim() || '';
						const isNestedOrdered = nestedLabel.match(/^\d+\)/);

						const newNestedList = doc.createElement(isNestedOrdered ? 'ol' : 'ul');

						// Process nested items (each list by its own descendants)
						const nestedItems = descendantsWhere(nestedList, isRoleListItem);
						nestedItems.forEach(nestedItem => {
							const nestedLi = doc.createElement('li');
							const nestedContent = firstDescendant(nestedItem, hasContentClass);

							if (nestedContent) {
								// Convert paragraph divs in nested items
								convertParagraphDivs(nestedContent, doc);
								transferContent(nestedContent, nestedLi);
							}

							newNestedList.appendChild(nestedLi);
						});

						nestedList.replaceWith(newNestedList);
					});

					transferContent(content, li);
				}

				list.appendChild(li);
			});

			return list;
		}
	},
	{
		selector: 'div[role="listitem"]',
		element: 'li',
		// Custom handler for list item content
		transform: (el: Element, doc: Document): Element => {
			const content = firstDescendant(el, hasContentClass);
			if (!content) return el;

			// Convert any paragraph divs inside that content only
			convertParagraphDivs(content, doc);

			return content;
		}
	}
];
