import { describe, expect, test } from 'vitest';
import {
	createCalloutNode,
	createDeleteNode,
	createDocumentNode,
	createListItemNode,
	createListNode,
	createLinkNode,
	createNodeId,
	createParagraphNode,
	createTableNode,
	createTextNode,
	type ProfileInlineNode
} from '../../src/profile/nodes';
import { GfmProfileExporter } from '../../src/exporters/gfm/exporter';
import { CommonMarkProfileExporter } from '../../src/exporters/commonmark/exporter';
import { validatedProfile } from '../helpers/profile-fixtures';

let nextId = 1;
function nodeId() {
	const result = createNodeId(`n${nextId++}`);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5202 Story C GFM exporter', () => {
	test('emits GFM extensions and keeps capability/degradation accounting', () => {
		const link = createLinkNode(nodeId(), 'https://example.test', [createTextNode(nodeId(), 'https://example.test')]);
		const inline: ProfileInlineNode[] = [
			createDeleteNode(nodeId(), [createTextNode(nodeId(), 'removed')]),
			createTextNode(nodeId(), ' '),
			link
		];
		const task = createListNode(nodeId(), false, [
			createListItemNode(nodeId(), [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'done')])
			], undefined, true)
		]);
		const table = createTableNode(
			nodeId(),
			[{ section: 'head', cells: [{ header: true, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Name')])] }] }, { section: 'body', cells: [{ header: false, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Ada')])] }] }]
		);
		const content = createDocumentNode(nodeId(), [
			createParagraphNode(nodeId(), inline),
			task,
			table,
			createCalloutNode(nodeId(), 'warning', [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Caution')])
			])
		]);

		const result = new GfmProfileExporter().export(validatedProfile(content), 'gfm');
		expect(result.status).toBe('lossy');
		if (result.status !== 'lossy') return;
		expect(result.output).toContain('~~removed~~');
		expect(result.output).toContain('<https://example.test>');
		expect(result.output).toContain('- [x] done');
		expect(result.output).toContain('| Name |');
		expect(result.output).toContain('> [!WARNING]');
		expect(result.degradations).toEqual(expect.arrayContaining([
			{ kind: 'callout', strategy: 'plain-text', count: 1 }
		]));
	});

	test('does not route the CommonMark exporter through the GFM format', () => {
		const content = createDocumentNode(nodeId(), [
			createParagraphNode(nodeId(), [
				createDeleteNode(nodeId(), [createTextNode(nodeId(), 'removed')])
			])
		]);
		const result = new CommonMarkProfileExporter().export(validatedProfile(content), 'commonmark');
		expect(result.status).toBe('lossy');
		if (result.status !== 'lossy') return;
		expect(result.output).not.toContain('~~removed~~');
		expect(result.output).toContain('removed');
	});
});
