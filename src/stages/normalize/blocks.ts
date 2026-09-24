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
			const firstItem = el.querySelector('div[role="listitem"] .label');
			const label = firstItem?.textContent?.trim() || '';
			const isOrdered = label.match(/^\d+\)/);

			// Create the appropriate list type
			const list = doc.createElement(isOrdered ? 'ol' : 'ul');

			// Process each list item
			const items = el.querySelectorAll('div[role="listitem"]');
			items.forEach(item => {
				const li = doc.createElement('li');
				const content = item.querySelector('.content');

				if (content) {
					// Convert any paragraph divs inside content
					const paragraphDivs = content.querySelectorAll('div[role="paragraph"]');
					paragraphDivs.forEach(div => {
						const p = doc.createElement('p');
						transferContent(div, p);
						div.replaceWith(p);
					});

					// Convert any nested lists recursively
					const nestedLists = content.querySelectorAll('div[role="list"]');
					nestedLists.forEach(nestedList => {
						const firstNestedItem = nestedList.querySelector('div[role="listitem"] .label');
						const nestedLabel = firstNestedItem?.textContent?.trim() || '';
						const isNestedOrdered = nestedLabel.match(/^\d+\)/);

						const newNestedList = doc.createElement(isNestedOrdered ? 'ol' : 'ul');

						// Process nested items
						const nestedItems = nestedList.querySelectorAll('div[role="listitem"]');
						nestedItems.forEach(nestedItem => {
							const nestedLi = doc.createElement('li');
							const nestedContent = nestedItem.querySelector('.content');

							if (nestedContent) {
								// Convert paragraph divs in nested items
								const nestedParagraphs = nestedContent.querySelectorAll('div[role="paragraph"]');
								nestedParagraphs.forEach(div => {
									const p = doc.createElement('p');
									transferContent(div, p);
									div.replaceWith(p);
								});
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
			const content = el.querySelector('.content');
			if (!content) return el;

			// Convert any paragraph divs inside content
			const paragraphDivs = content.querySelectorAll('div[role="paragraph"]');
			paragraphDivs.forEach(div => {
				const p = doc.createElement('p');
				transferContent(div, p);
				div.replaceWith(p);
			});

			return content;
		}
	}
];
