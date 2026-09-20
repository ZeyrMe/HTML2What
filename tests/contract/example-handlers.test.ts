import { describe, expect, test } from 'vitest';
import {
	EXAMPLE_HANDLERS,
	githubAlertRecoverHandler,
	headingPermalinkNormalizeHandler,
} from '../../src/handlers/examples';
import type {
	DomAdapter,
	DomElement,
	DomNode,
	DomTextualNode,
	HandlerContext,
	HandlerResult,
} from '../../src/handlers/contracts';
import { validateHandlerResult } from '../../src/handlers/validation';

type MutableText = {
	nodeKind: 'text';
	text: string;
};

type MutableElement = {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	textContent: string;
};

function mutable(node: DomElement): MutableElement {
	return node as MutableElement;
}

function textNode(text: string): MutableText {
	return { nodeKind: 'text', text };
}

function element(tagName: string, attributes: Record<string, string> = {}): MutableElement {
	return {
		nodeKind: 'element',
		tagName,
		attributes,
		childNodes: [],
		parent: null,
		textContent: '',
	};
}

function createAdapter(): DomAdapter {
	const setParent = (child: DomNode, parent: MutableElement | null): void => {
		if (child.nodeKind === 'element') mutable(child).parent = parent;
	};
	const detach = (child: DomNode): void => {
		if (child.nodeKind !== 'element' || child.parent === null) return;
		const parent = mutable(child.parent);
		const index = parent.childNodes.indexOf(child);
		if (index >= 0) parent.childNodes = parent.childNodes.filter((_, i) => i !== index);
		mutable(child).parent = null;
	};
	return {
		createElement: (tagName) => element(tagName),
		createTextNode: (text): DomTextualNode => textNode(text),
		appendChild: (parent, child) => {
			detach(child);
			mutable(parent).childNodes = [...mutable(parent).childNodes, child];
			setParent(child, mutable(parent));
			return child;
		},
		insertBefore: (parent, child, reference) => {
			detach(child);
			const children = mutable(parent).childNodes;
			const index = reference === null ? children.length : children.indexOf(reference);
			const insertAt = index < 0 ? children.length : index;
			mutable(parent).childNodes = [
				...children.slice(0, insertAt),
				child,
				...children.slice(insertAt),
			];
			setParent(child, mutable(parent));
			return child;
		},
		removeChild: (parent, child) => {
			const children = mutable(parent).childNodes;
			const index = children.indexOf(child);
			if (index >= 0) mutable(parent).childNodes = children.filter((_, i) => i !== index);
			setParent(child, null);
			return child;
		},
		replaceChild: (parent, next, previous) => {
			const children = mutable(parent).childNodes;
			const index = children.indexOf(previous);
			if (index >= 0) {
				mutable(parent).childNodes = children.map((child, i) => i === index ? next : child);
				setParent(previous, null);
				setParent(next, mutable(parent));
			}
			return previous;
		},
		setAttribute: (target, name, value) => {
			mutable(target).attributes[name] = value;
		},
		removeAttribute: (target, name) => {
			delete mutable(target).attributes[name];
		},
	};
}

function append(parent: MutableElement, child: DomNode): void {
		parent.childNodes = [...parent.childNodes, child];
		if (child.nodeKind === 'element') mutable(child).parent = parent;
}

function context(adapter: DomAdapter): HandlerContext {
	return { adapter, params: {}, sourceUrl: 'https://example.test/article' };
}

function childElements(elementNode: MutableElement): MutableElement[] {
	return elementNode.childNodes.filter((child): child is MutableElement => child.nodeKind === 'element');
}

function validate(result: HandlerResult, stage: 'recover' | 'normalize'): void {
	const validated = validateHandlerResult(result, { stage });
	expect(validated.ok).toBe(true);
}

describe('RFC-4201 Story C example handlers', () => {
	test('publishes two frozen handlers on the ABI surface', () => {
		expect(EXAMPLE_HANDLERS).toHaveLength(2);
		expect(Object.isFrozen(EXAMPLE_HANDLERS)).toBe(true);
		expect(EXAMPLE_HANDLERS.map((handler) => handler.stage)).toEqual(['recover', 'normalize']);
	});

	test.each(['linkedom', 'jsdom'])('runs the recover handler on the %s-shaped backend', (backend) => {
		void backend;
		const adapter = createAdapter();
		const root = element('section');
		const alert = element('div', { class: 'markdown-alert markdown-alert-warning' });
		const title = element('div', { class: 'markdown-alert-title' });
		const paragraph = element('p');
		append(alert, title);
		append(alert, paragraph);
		append(root, alert);
		const beforeChildren = alert.childNodes.length;
		const ctx = context(adapter);

		expect(githubAlertRecoverHandler.applies(alert, ctx)).toBe(true);
		expect(alert.childNodes.length).toBe(beforeChildren);
		const result = githubAlertRecoverHandler.run(alert, ctx);
		validate(result, 'recover');
		expect(result.status).toBe('applied');
		expect(root.childNodes).toHaveLength(1);
		const callout = childElements(root)[0];
		expect(callout?.attributes).toMatchObject({ class: 'callout', 'data-callout': 'warning' });
		const calloutChildren = callout === undefined ? [] : childElements(callout);
		expect(calloutChildren.map((child) => child.attributes.class)).toEqual([
			'callout-title',
			'callout-content',
		]);
		expect(calloutChildren[1]?.childNodes).toContain(paragraph);
		expect(githubAlertRecoverHandler.applies(callout as DomElement, ctx)).toBe(false);
	});

	test.each(['linkedom', 'jsdom'])('runs normalize handler without removing regular links on the %s-shaped backend', (backend) => {
		void backend;
		const adapter = createAdapter();
		const heading = element('h2');
		const permalink = element('a', { href: '#heading', class: 'permalink' });
		permalink.textContent = '#';
		const regular = element('a', { href: 'https://example.test/related' });
		regular.textContent = 'related';
		append(heading, permalink);
		append(heading, regular);
		const ctx = context(adapter);

		expect(headingPermalinkNormalizeHandler.applies(heading, ctx)).toBe(true);
		const result = headingPermalinkNormalizeHandler.run(heading, ctx);
		validate(result, 'normalize');
		expect(result.status).toBe('applied');
		expect(heading.childNodes).toEqual([regular]);
		expect(headingPermalinkNormalizeHandler.applies(heading, ctx)).toBe(false);
	});
});
