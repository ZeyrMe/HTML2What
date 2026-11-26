import { describe, expect, test } from 'vitest';
import {
	createCalloutNode,
	createCodeBlockNode,
	createDeleteNode,
	createDocumentNode,
	createFootnoteRefNode,
	createHeadingNode,
	createImageNode,
	createLinkNode,
	createMathBlockNode,
	createMathInlineNode,
	createNodeId,
	createParagraphNode,
	createTableNode,
	createTextNode,
	createThematicBreakNode,
	type ProfileInlineNode,
} from '../../src/profile/nodes';
import { createFootnoteId } from '../../src/profile/references';
import { CommonMarkProfileExporter } from '../../src/exporters/commonmark/exporter';
import { renderProfileCommonMark } from '../../src/exporters/commonmark/renderer';
import { validatedProfile } from '../helpers/profile-fixtures';
import { exportDocument } from '../../src/api/export';

let nextId = 1;
function nodeId() {
	const result = createNodeId(`n${nextId++}`);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

function footnoteId(value: string) {
	const result = createFootnoteId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5202 Story B CommonMark exporter', () => {
	test.each(['commonmark', 'gfm', 'obsidian'] as const)('%s keeps multiline attributes separate from text hard breaks', format => {
		const profile = validatedProfile(createDocumentNode(nodeId(), [createParagraphNode(nodeId(), [
			createImageNode(nodeId(), 'image.png', 'image\n \n alternative', 'image\n title'),
			createLinkNode(nodeId(), '/next', [createTextNode(nodeId(), 'next')], 'link\n title')
		])]));
		const exported = exportDocument(profile, { format });
		if (exported.status === 'failure') throw new Error(exported.error.message);
		expect(exported.output).toContain('![image\nalternative](image.png "image\ntitle")');
		expect(exported.output).toContain('[next](/next "link\ntitle")');
		expect(exported.output).not.toContain('  \n');
	});

	test('renders standard Markdown and reports every non-CommonMark fallback', () => {
		const inline: ProfileInlineNode[] = [
			createTextNode(nodeId(), 'literal * and [brackets]'),
			createDeleteNode(nodeId(), [createTextNode(nodeId(), 'deleted')]),
			createMathInlineNode(nodeId(), 'x^2'),
			createFootnoteRefNode(nodeId(), 'fn1'),
		];
		const content = createDocumentNode(nodeId(), [
			createHeadingNode(nodeId(), 2, [createTextNode(nodeId(), 'Title')]),
			createParagraphNode(nodeId(), inline),
			createTableNode(
				nodeId(),
				[{ section: 'head', cells: [{ header: true, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Name')])] }] }, { section: 'body', cells: [{ header: false, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'A & B')])] }] }],
			),
			createMathBlockNode(nodeId(), '<x>'),
			createCalloutNode(nodeId(), 'warning', [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'Caution')]),
			]),
			createCodeBlockNode(nodeId(), 'const x = 1;', 'ts'),
			createThematicBreakNode(nodeId()),
		]);
		const profile = validatedProfile(content, [
			{ id: footnoteId('fn1'), label: '1', content: [createTextNode(nodeId(), 'source')] },
		]);

		const result = new CommonMarkProfileExporter().export(profile, 'commonmark');
		expect(result.status).toBe('lossy');
		if (result.status !== 'lossy') return;
		expect(result.output).toContain('## Title');
		expect(result.output).toContain('literal \\* and \\[brackets\\]');
		expect(result.output).toContain('<span class="math-inline">x^2</span>');
		expect(result.output).toContain('<table>');
		expect(result.output).toContain('&amp;');
		expect(result.output).toContain('> **Warning**');
		expect(result.output).toContain('```ts');
		expect(result.output).toContain('[1]');
		expect(result.output).toContain('[1]\n\nsource');
		expect(result.output).not.toMatch(/\|\s*---/);
		expect(result.output).not.toContain('~~deleted~~');
		expect(result.output).not.toContain('[^1]');
		expect(result.degradations).toEqual(
			expect.arrayContaining([
				{ kind: 'delete', strategy: 'plain-text', count: 1 },
				{ kind: 'footnoteRef', strategy: 'plain-text', count: 1 },
				{ kind: 'mathBlock', strategy: 'html-passthrough', count: 1 },
				{ kind: 'mathInline', strategy: 'html-passthrough', count: 1 },
				{ kind: 'table', strategy: 'html-passthrough', count: 1 },
				{ kind: 'callout', strategy: 'plain-text', count: 1 },
			]),
		);
	});

	test('fail policy returns no output when a fallback is required', () => {
		const profile = validatedProfile(
			createDocumentNode(nodeId(), [
				createParagraphNode(nodeId(), [createMathInlineNode(nodeId(), 'x')]),
			]),
		);
		const result = new CommonMarkProfileExporter().export(profile, 'commonmark', {
			common: { failurePolicy: 'fail' },
		});
		expect(result.status).toBe('failure');
		expect('output' in result).toBe(false);
		expect(result.diagnostics[0]?.code).toBe('commonmark/math-inline-html-fallback');
	});

	test('simple profiles are exact and renderer state is isolated per call', () => {
		const profile = validatedProfile(
			createDocumentNode(nodeId(), [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'one')]),
			]),
		);
		const first = renderProfileCommonMark(profile);
		const second = renderProfileCommonMark(profile);
		expect(first).toEqual(second);
		expect(first.degradations).toEqual([]);
		expect(first.output).toBe('one');
		expect(Object.isFrozen(first)).toBe(true);
	});
});
