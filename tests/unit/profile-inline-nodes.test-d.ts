import {
	assertNeverProfileNode,
	createBlockquoteNode,
	createEmphasisNode,
	createNodeId,
	createParagraphNode,
	createTextNode,
	type ProfileNode
} from '../../src/profile/nodes';

const result = createNodeId('n1');
if (result.ok) {
	const id = result.id;
	const text = createTextNode(id, 'text');
	const paragraph = createParagraphNode(id, [text]);

	// @ts-expect-error Block nodes cannot be nested in an inline container.
	createEmphasisNode(id, [paragraph]);

	// @ts-expect-error Inline nodes cannot be nested in a blockquote container.
	createBlockquoteNode(id, [text]);

	const exhaustive = (node: ProfileNode): string => {
		switch (node.kind) {
			case 'text':
			case 'document':
			case 'unknownBlock':
			case 'unknownInline':
			case 'heading':
			case 'paragraph':
			case 'blockquote':
			case 'list':
			case 'listItem':
			case 'codeBlock':
			case 'mathBlock':
			case 'table':
			case 'figure':
			case 'media':
			case 'callout':
			case 'thematicBreak':
			case 'emphasis':
			case 'strong':
			case 'delete':
			case 'subscript':
			case 'superscript':
			case 'codeInline':
			case 'mathInline':
			case 'link':
			case 'image':
			case 'break':
			case 'footnoteRef':
				return node.kind;
			default:
				return assertNeverProfileNode(node);
		}
	};
	void exhaustive;
}
