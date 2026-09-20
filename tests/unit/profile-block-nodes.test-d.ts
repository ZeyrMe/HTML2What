import {
	createBlockquoteNode,
	createHeadingNode,
	createListItemNode,
	createListNode,
	createNodeId,
	createParagraphNode,
	createTextNode,
	type ProfileParagraphNode
} from '../../src/profile/nodes';

const idResult = createNodeId('n1');
if (idResult.ok) {
	const id = idResult.id;
	const text = createTextNode(id, 'text');
	const paragraph = createParagraphNode(id, [text]);

	// @ts-expect-error Block nodes cannot be nested in an inline heading slot.
	createHeadingNode(id, 1, [paragraph]);

	// @ts-expect-error Inline text cannot be used as a blockquote child.
	createBlockquoteNode(id, [text]);

	// @ts-expect-error A list accepts list items, not arbitrary block nodes.
	createListNode(id, false, [paragraph]);

	// @ts-expect-error A list item accepts block nodes, not inline text.
	createListItemNode(id, [text]);

	const typedParagraph: ProfileParagraphNode = paragraph;
	void typedParagraph;
}
