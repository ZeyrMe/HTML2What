import { describe, expect, test } from 'vitest';
import {
	createCalloutNode,
	createDocumentNode,
	createImageNode,
	createLinkNode,
	createMathBlockNode,
	createNodeId,
	createParagraphNode,
	createTextNode
} from '../../src/profile/nodes';
import { ObsidianMarkdownProfileExporter } from '../../src/exporters/obsidian/exporter';
import { validatedProfile } from '../helpers/profile-fixtures';

let nextId = 100;
function nodeId() {
	const result = createNodeId(`n${nextId++}`);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5203 Story C Obsidian exporter', () => {
	test('composes semantic output with explicit frontmatter, wiki links and attachments', () => {
		const content = createDocumentNode(nodeId(), [
			createCalloutNode(nodeId(), 'warning', [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Caution')])
			]),
			createParagraphNode(nodeId(), [
				createLinkNode(nodeId(), 'https://example.test/note', [createTextNode(nodeId(), 'Note')]),
				createImageNode(nodeId(), 'https://example.test/image.png', 'Diagram')
			]),
			createMathBlockNode(nodeId(), 'x^2')
		]);
		const profile = validatedProfile(content);
		const result = new ObsidianMarkdownProfileExporter().exportWithFlavorOptions(profile, {
			obsidian: {
				includeFrontmatter: true,
				wikiLinks: {
					enabled: true,
					targets: new Map([['https://example.test/note', 'Notes/Note']])
				},
				attachments: {
					enabled: true,
					paths: new Map([['https://example.test/image.png', 'attachments/image.png']])
				}
			}
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toContain('> [!warning]');
		expect(result.output).toContain('[[Notes/Note|Note]]');
		expect(result.output).toContain('![Diagram](attachments/image.png)');
		expect(result.output).toContain('$$\nx^2\n$$');
		expect(result.diagnostics).toEqual([]);
	});

	test('escapes image alt text and title so hostile values cannot break the image syntax', () => {
		const content = createDocumentNode(nodeId(), [
			createParagraphNode(nodeId(), [
				createImageNode(
					nodeId(),
					'https://example.test/image.png',
					'a]b [nested',
					'say "hi"'
				)
			])
		]);
		const result = new ObsidianMarkdownProfileExporter().exportWithFlavorOptions(
			validatedProfile(content),
			{}
		);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		// `]` must be escaped, otherwise `![a]b](src)` is unparsable and the
		// image is silently lost; the quoted title must escape `"`.
		expect(result.output).toContain(
				'![a\\]b \\[nested](https://example.test/image.png "say \\"hi\\"")'
		);
	});

	test('rejects unsafe mapped targets without dropping readable content', () => {
		const content = createDocumentNode(nodeId(), [
			createParagraphNode(nodeId(), [
				createLinkNode(nodeId(), 'https://example.test/note', [createTextNode(nodeId(), 'Note')])
			])
		]);
		const result = new ObsidianMarkdownProfileExporter().exportWithFlavorOptions(validatedProfile(content), {
			obsidian: {
				wikiLinks: {
					enabled: true,
					targets: new Map([['https://example.test/note', '../escape']])
				}
			}
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toContain('[Note](https://example.test/note)');
		expect(result.diagnostics).toContainEqual({
			code: 'obsidian-md/unsafe-wiki-link-target',
			path: ''
		});
	});
});
