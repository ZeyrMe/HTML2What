import { describe, expect, test } from 'vitest';
import {
	assertNeverProfileNode,
	createBreakNode,
	createCodeInlineNode,
	createDeleteNode,
	createEmphasisNode,
	createFootnoteRefNode,
	createImageNode,
	createLinkNode,
	createMathInlineNode,
	createNodeId,
	createStrongNode,
	createSubscriptNode,
	createSuperscriptNode,
	createTextNode,
	isProfileNodeKind,
	normalizeProfileNodeKind,
	type ProfileInlineNode
} from '../../src/profile/nodes';

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-3101 Story C profile inline nodes', () => {
		test('constructs the complete inline closed set with frozen children', () => {
		const text = createTextNode(nodeId('n1'), 'text');
		const children: ProfileInlineNode[] = [text];
		const emphasis = createEmphasisNode(nodeId('n2'), children);
		const strong = createStrongNode(nodeId('n3'), children);
		const deleted = createDeleteNode(nodeId('n4'), children);
		const subscript = createSubscriptNode(nodeId('n22'), children);
		const superscript = createSuperscriptNode(nodeId('n23'), children);
		const nodes: ProfileInlineNode[] = [
			emphasis,
			strong,
			deleted,
			subscript,
			superscript,
			createCodeInlineNode(nodeId('n5'), 'code'),
			createMathInlineNode(nodeId('n6'), 'x^2'),
			createLinkNode(nodeId('n7'), 'https://example.com', children, 'Example'),
			createImageNode(nodeId('n8'), 'https://example.com/image.png', 'alt', 'Image'),
			createBreakNode(nodeId('n9')),
			createFootnoteRefNode(nodeId('n10'), 'fn-1')
		];
		children.push(createTextNode(nodeId('n11'), 'late'));

		expect(nodes.map((node) => node.kind)).toEqual([
			'emphasis',
			'strong',
			'delete',
			'subscript',
			'superscript',
			'codeInline',
			'mathInline',
			'link',
			'image',
			'break',
			'footnoteRef'
		]);
		expect(emphasis.children).toHaveLength(1);
		expect(strong.children).toHaveLength(1);
		expect(deleted.children).toHaveLength(1);
		expect(Object.isFrozen(nodes[0])).toBe(true);
		expect(Object.isFrozen(emphasis.children)).toBe(true);
		for (const node of nodes) expect(Object.isFrozen(node)).toBe(true);
	});

	test('keeps link and image fields limited to stable semantics', () => {
		const link = createLinkNode(nodeId('n20'), '/docs', [], undefined);
		const image = createImageNode(nodeId('n21'), '/image.png');

		expect(link).toEqual({ kind: 'link', id: 'n20', href: '/docs', children: [] });
		expect(image).toEqual({ kind: 'image', id: 'n21', src: '/image.png' });
		expect('attributes' in link).toBe(false);
		expect('class' in image).toBe(false);
		expect('style' in image).toBe(false);
	});

	test('round-trips every inline kind through the exhaustive kind helpers', () => {
		const kinds = [
			'emphasis',
			'strong',
			'delete',
			'subscript',
			'superscript',
			'codeInline',
			'mathInline',
			'link',
			'image',
			'break',
			'footnoteRef'
		] as const;
		for (const kind of kinds) {
			expect(isProfileNodeKind(kind)).toBe(true);
			expect(normalizeProfileNodeKind(kind)).toBe(kind);
		}
	});

	test('does not silently accept an impossible exhaustive value', () => {
		const impossible = (): never => {
			throw new Error('test sentinel');
		};
		expect(() => assertNeverProfileNode(impossible())).toThrow('test sentinel');
	});
});
