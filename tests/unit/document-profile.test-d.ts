import { createDocumentProfile } from '../../src/profile/document';
import { createNodeId, createTextNode } from '../../src/profile/nodes';

const id = createNodeId('n1');
if (id.ok) {
	const profile = createDocumentProfile(
		{
			claims: [{ key: 'title', value: null, source: 'meta', confidence: 0.5 }]
		},
		createTextNode(id.id, 'content')
	);
	void profile;
}

// @ts-expect-error Metadata keys are a closed semantic set, not an arbitrary dictionary.
createDocumentProfile({ claims: [{ key: 'random', value: 'x', source: 'test', confidence: 1 }] }, createTextNode(id.ok ? id.id : (() => { throw new Error('unreachable'); })(), 'content'));
