import { describe, expect, test } from 'vitest';
import type {
	CanonicalDomNode,
	CanonicalDomNodeKind,
	DomCanonicalizerAdapter
} from '../../src/stages/normalize/dom-adapter';
import { createDefinedFallback } from '../../src/stages/normalize/fallback';
import { canonicalizeProfile } from '../../src/stages/normalize/profile-canonicalizer';
import { parseDocument } from '../helpers';

type TestElement = Node & { readonly getAttribute: (name: string) => string | null };

function adapt(node: Node): CanonicalDomNode {
	const kindByNodeType: Readonly<Record<number, CanonicalDomNodeKind>> = {
		1: 'element',
		3: 'text',
		4: 'cdata-section',
		7: 'processing-instruction',
		8: 'comment',
		9: 'document',
		10: 'document-type',
		11: 'document-fragment'
	};
	const kind = kindByNodeType[node.nodeType] ?? 'document-fragment';
	const tagName = kind === 'element' ? node.nodeName.toLowerCase() : undefined;
	const element = node.nodeType === 1 ? (node as TestElement) : undefined;
	let semantics: CanonicalDomNode['semantics'];
	if (tagName === 'a') {
		semantics = { role: 'link', href: element?.getAttribute('href') ?? '' };
	}
	if (tagName === 'img') {
		semantics = { role: 'image', src: element?.getAttribute('src') ?? '' };
	}
	return Object.freeze({
		kind,
		tagName,
		text: kind === 'text' || kind === 'cdata-section' ? node.nodeValue ?? '' : undefined,
		semantics,
		childNodes: Object.freeze(Array.from(node.childNodes, adapt)),
		location: undefined
	});
}

const adapter: DomCanonicalizerAdapter<Node> = { adapt };

function run(html: string) {
	const document = parseDocument(`<html><body>${html}</body></html>`);
	if (document.body === null) throw new Error('test document has no body');
	const fallback = createDefinedFallback();
	const result = canonicalizeProfile(document.body, adapter, { onUnknownNode: fallback.handle });
	return { fallback, result };
}

describe(`RFC-3203 Story A defined fallback (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('promotes unknown inline content and retains unknown block content as a stable degradation', () => {
		const { fallback, result } = run('<p>Before <x-inline>Hello <strong>world</strong></x-inline></p><x-block>Body</x-block>');

		expect(result.validation.ok).toBe(true);
		expect(result.issues).toEqual([]);
		expect(result.root.children).toHaveLength(2);
		expect(result.root.children[0]).toMatchObject({
			kind: 'paragraph',
			children: [{ kind: 'text', value: 'Before Hello world' }]
		});
		expect(result.root.children[1]).toMatchObject({
			kind: 'unknownBlock',
			reason: 'unsupported-element',
			children: [{ kind: 'paragraph', children: [{ kind: 'text', value: 'Body' }] }]
		});
		expect(fallback.issues).toEqual([]);
	});

	test('lifts block children from an unknown block and emits no raw HTML escape hatch', () => {
		const { result } = run('<x-wrapper><h2>Heading</h2><p>Paragraph</p></x-wrapper>');

		expect(result.root.children).toHaveLength(2);
		expect(result.root.children[0]).toMatchObject({ kind: 'heading', level: 2 });
		expect(result.root.children[1]).toMatchObject({ kind: 'paragraph' });
		expect(JSON.stringify(result.profile)).not.toMatch(/<x-wrapper|rawHtml|innerHTML/i);
	});

	test('drops dangerous elements and invisible control-only content with typed diagnostics', () => {
		const { fallback, result } = run('<script>alert(1)</script><style>.x{display:none}</style><template>hidden</template><x-empty>\u200B\u0000</x-empty><p>Visible</p>');

		expect(result.root.children).toHaveLength(1);
		expect(result.root.children[0]).toMatchObject({ kind: 'paragraph', children: [{ value: 'Visible' }] });
		expect(fallback.issues.map((issue) => issue.code)).toEqual([
			'fallback-dropped-dangerous-element',
			'fallback-dropped-dangerous-element',
			'fallback-dropped-dangerous-element',
			'fallback-dropped-invisible-content'
		]);
		expect(fallback.issues.every((issue) => Object.isFrozen(issue))).toBe(true);
	});

	test('rejects dangerous URL semantics when routed through the fallback handler', () => {
		const fallback = createDefinedFallback();
		const dangerousLink: CanonicalDomNode = Object.freeze({
			kind: 'element',
			tagName: 'x-link',
			text: undefined,
			semantics: { role: 'link' as const, href: 'javascript:alert(1)' },
			childNodes: Object.freeze([]),
			location: undefined
		});
		fallback.handle({
			node: dangerousLink,
			slot: 'inline',
			mintNodeId: () => {
				throw new Error('dangerous URL should not mint a node');
			},
			canonicalizeInline: () => [],
			canonicalizeBlock: () => []
		});

		expect(fallback.issues.map((issue) => issue.code)).toContain('fallback-dropped-dangerous-url');
	});

	test('does not retain arbitrary DOM attributes in Profile output', () => {
		const { result } = run('<x-secret class="private" id="node-1" data-token="abc" onclick="alert(1)">Readable</x-secret>');

		const serialized = JSON.stringify(result.profile);
		expect(serialized).not.toMatch(/private|node-1|data-token|onclick|alert\(1\)/);
		expect(serialized).toContain('Readable');
	});
});
