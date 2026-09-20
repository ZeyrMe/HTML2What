import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	createParagraphNode,
	createTextNode,
	type ProfileNode
} from '../../src/profile/nodes';
import {
	canonicalizeProfile,
	type UnknownNodeContext
} from '../../src/stages/normalize/profile-canonicalizer';
import type {
	CanonicalDomNode,
	CanonicalDomNodeKind,
	DomCanonicalizerAdapter
} from '../../src/stages/normalize/dom-adapter';
import { parseDocument } from '../helpers';

function adaptDomNode(node: Node): CanonicalDomNode {
	const kindByNodeType: Readonly<Record<number, CanonicalDomNodeKind>> = {
		1: 'element',
		3: 'text',
		4: 'cdata-section',
		7: 'processing-instruction',
		8: 'comment',
		10: 'document-type',
		11: 'document-fragment',
		9: 'document'
	};
	const kind = kindByNodeType[node.nodeType] ?? 'document-fragment';
	const children = Object.freeze(Array.from(node.childNodes, adaptDomNode));
	return Object.freeze({
		kind,
		tagName: kind === 'element' ? node.nodeName.toLowerCase() : undefined,
		text: kind === 'text' || kind === 'cdata-section' ? node.nodeValue ?? '' : undefined,
		childNodes: children,
		location: undefined
	});
}

const adapter: DomCanonicalizerAdapter<Node> = { adapt: adaptDomNode };

function canonicalizeBody(
	html: string,
	onUnknownNode?: (context: UnknownNodeContext) => ProfileNode | readonly ProfileNode[] | undefined
) {
	const document = parseDocument(`<html><body>${html}</body></html>`);
	if (document.body === null) throw new Error('test document has no body');
	return canonicalizeProfile(document.body, adapter, { onUnknownNode });
}

function profileContent(result: ReturnType<typeof canonicalizeBody>): readonly ProfileNode[] {
	return result.root.children;
}

describe(`RFC-3202 Story A canonicalizer (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('normalizes whitespace, merges adjacent text, trims paragraph boundaries, and drops empty paragraphs', () => {
		const result = canonicalizeBody('  alpha\n   beta <p>  hello\n world </p><p> \t </p> tail  ');

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		expect(profileContent(result)).toEqual([
			{
				kind: 'paragraph',
				id: 'n2',
				children: [{ kind: 'text', id: 'n3', value: 'alpha beta' }]
			},
			{
				kind: 'paragraph',
				id: 'n5',
				children: [{ kind: 'text', id: 'n4', value: 'hello world' }]
			},
			{
				kind: 'paragraph',
				id: 'n6',
				children: [{ kind: 'text', id: 'n7', value: 'tail' }]
			}
		]);
	});

	test('requires explicit unknown-node handling and never emits raw DOM attributes', () => {
		const unhandled = canonicalizeBody('<div class="secret" id="dom-id" data-kind="raw">content</div>');
		expect(unhandled.issues.map((issue) => issue.code)).toEqual(['unknown-node-without-handler']);
		expect(JSON.stringify(unhandled.root)).not.toMatch(/secret|dom-id|data-kind/);

		const handled = canonicalizeBody(
			'<div class="secret" id="dom-id" data-kind="raw">content</div>',
			(context) => {
				const children = context.canonicalizeInline(context.node.childNodes);
				return createParagraphNode(context.mintNodeId(), children);
			}
		);
		expect(handled.issues).toEqual([]);
		expect(handled.validation.ok).toBe(true);
		expect(JSON.stringify(handled.root)).not.toMatch(/secret|dom-id|data-kind/);
		expect(handled.root.children).toHaveLength(1);
	});

	test('produces the same Profile for semantically equivalent unknown elements handled by the same callback', () => {
		const handler = (context: UnknownNodeContext): ProfileNode =>
			createParagraphNode(context.mintNodeId(), context.canonicalizeInline(context.node.childNodes));
		const div = canonicalizeBody('<div>same meaning</div>', handler);
		const aside = canonicalizeBody('<aside>same meaning</aside>', handler);

		expect(div.issues).toEqual([]);
		expect(aside.issues).toEqual([]);
		expect(JSON.stringify(div.profile)).toBe(JSON.stringify(aside.profile));
	});

	test('reports illegal block-in-inline nesting instead of silently lifting it', () => {
		const nested: CanonicalDomNode = {
			kind: 'document',
			tagName: undefined,
			text: undefined,
			location: undefined,
			childNodes: [
				{
					kind: 'element',
					tagName: 'p',
					text: undefined,
					location: undefined,
					childNodes: [
						{ kind: 'text', tagName: undefined, text: 'outer ', location: undefined, childNodes: [] },
						{
							kind: 'element',
							tagName: 'p',
							text: undefined,
							location: undefined,
							childNodes: [{ kind: 'text', tagName: undefined, text: 'nested', location: undefined, childNodes: [] }]
						}
					]
				}
			]
		};
		const result = canonicalizeProfile(nested, { adapt: (value) => value });

		expect(result.issues.map((issue) => issue.code)).toContain('illegal-block-in-inline-slot');
		expect(result.root.children).toHaveLength(1);
		expect(result.root.children[0]?.kind).toBe('paragraph');
	});

	test('mints local deterministic IDs and validates the document root', () => {
		const first = canonicalizeBody('<p>one</p><p>two</p>');
		const second = canonicalizeBody('<p>one</p><p>two</p>');

		expect(JSON.stringify(first.root)).toBe(JSON.stringify(second.root));
		expect(first.root.id).toBe('n1');
		expect(Object.isFrozen(first.root)).toBe(true);
		expect(Object.isFrozen(first.root.children)).toBe(true);
		expect(first.validation.issues).toEqual([]);
	});

	test('keeps the canonicalizer DOM-free and independent of rules, source adapters, and exporters', () => {
		const source = [
			readFileSync('src/stages/normalize/dom-adapter.ts', 'utf8'),
			readFileSync('src/stages/normalize/profile-canonicalizer.ts', 'utf8')
		].join('\n');
		expect(source).not.toMatch(/from\s+['"][^'"]*(?:linkedom|jsdom|rules?|source|exporter)[^'"]*['"]/i);
		expect(source).not.toMatch(/\b(?:document|window|fetch)\s*\./i);
	});
});
