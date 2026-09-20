import type { NodeId, ProfileTextNode } from '../../src/profile/nodes';
import { createNodeId } from '../../src/profile/nodes';

const result = createNodeId('n1');
if (result.ok) {
	const id: NodeId = result.id;
	const text: ProfileTextNode = { kind: 'text', id, value: 'text' };
	void text;
}

if (result.ok) {
	// @ts-expect-error A text node is a leaf and cannot carry children.
	const invalidText: ProfileTextNode = { kind: 'text', id: result.id, value: 'text', children: [] };
	void invalidText;
}
