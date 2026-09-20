import {
	createFootnoteId,
	createReferenceIndex,
	type FootnoteId,
	type FootnoteReferenceInput
} from '../../src/profile/references';
import { createNodeId } from '../../src/profile/nodes';

const footnote = createFootnoteId('fn1');
const node = createNodeId('n1');
if (footnote.ok && node.ok) {
	const reference: FootnoteReferenceInput = { definitionId: footnote.id, nodeId: node.id };
	void createReferenceIndex([{ id: footnote.id, content: [] }], [reference]);
	const typedId: FootnoteId = footnote.id;
	void typedId;
}

// @ts-expect-error A raw DOM/string id cannot be used as a footnote id.
const invalid: FootnoteId = 'fn1';
void invalid;
