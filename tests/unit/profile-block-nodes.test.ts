import { describe, expect, test } from 'vitest';
import {
	createBlockquoteNode,
	createCalloutNode,
	createCodeBlockNode,
	createFigureNode,
	createHeadingNode,
	createListItemNode,
	createListNode,
	createMathBlockNode,
	createNodeId,
	createParagraphNode,
	createTableNode,
	createTextNode,
	createThematicBreakNode,
	createUnknownBlockNode,
	type ProfileBlockNode,
	type ProfileInlineNode,
	type ProfileTableRow
} from '../../src/profile/nodes';

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-3101 Story B profile block nodes', () => {
	test('constructs every block kind with frozen semantic fields', () => {
		const text = createTextNode(nodeId('n1'), 'inline');
		const inline: ProfileInlineNode[] = [text];
		const paragraph = createParagraphNode(nodeId('n2'), inline);
		const listItem = createListItemNode(nodeId('n3'), [paragraph]);
		const blockChildren: ProfileBlockNode[] = [paragraph];
		const tableRow: ProfileTableRow = { cells: [{ header: false, children: [paragraph] }] };
		const heading = createHeadingNode(nodeId('n4'), 2, inline);
		const table = createTableNode(nodeId('n9'), [tableRow]);
		const unknown = createUnknownBlockNode(nodeId('n13'), 'unsupported-element', blockChildren);
		const nodes: ProfileBlockNode[] = [
			heading,
			paragraph,
			createBlockquoteNode(nodeId('n5'), [paragraph]),
			createListNode(nodeId('n6'), true, [listItem]),
			createCodeBlockNode(nodeId('n7'), 'const x = 1;', 'ts'),
			createMathBlockNode(nodeId('n8'), 'x^2'),
			table,
			createFigureNode(nodeId('n10'), [paragraph], inline),
			createCalloutNode(nodeId('n11'), 'warning', [paragraph]),
			createThematicBreakNode(nodeId('n12')),
			unknown
		];

		expect(nodes.map((node) => node.kind)).toEqual([
			'heading',
			'paragraph',
			'blockquote',
			'list',
			'codeBlock',
			'mathBlock',
			'table',
			'figure',
			'callout',
			'thematicBreak',
			'unknownBlock'
		]);
		for (const node of nodes) expect(Object.isFrozen(node)).toBe(true);
		expect(Object.isFrozen(heading.children)).toBe(true);
		expect(Object.isFrozen(table.rows[0]?.cells)).toBe(true);
		expect(Object.isFrozen(table.rows[0])).toBe(true);
	});

	test('deep-copies nested children and omits optional fields when absent', () => {
		const text = createTextNode(nodeId('n20'), 'caption');
		const paragraph = createParagraphNode(nodeId('n21'), [text]);
		const source: ProfileBlockNode[] = [paragraph];
		const figure = createFigureNode(nodeId('n22'), source);
		source.push(createThematicBreakNode(nodeId('n23')));

		expect(figure.children).toHaveLength(1);
		expect('caption' in figure).toBe(false);
		expect('language' in createCodeBlockNode(nodeId('n24'), 'code')).toBe(false);
		expect(Object.isFrozen(figure.children)).toBe(true);
	});

	test('preserves the closed enum values for heading and callout semantics', () => {
		expect(createHeadingNode(nodeId('n30'), 6, []).level).toBe(6);
		expect(createCalloutNode(nodeId('n31'), 'caution', []).calloutKind).toBe('caution');
	});
});
