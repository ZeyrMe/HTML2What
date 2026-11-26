import { describe, expect, test } from 'vitest';
import {
	createBlockquoteNode,
	createCalloutNode,
	createCodeBlockNode,
	createDocumentNode,
	createFigureNode,
	createFootnoteRefNode,
	createHeadingNode,
	createImageNode,
	createLinkNode,
	createListItemNode,
	createListNode,
	createMathBlockNode,
	createMathInlineNode,
	createNodeId,
	createParagraphNode,
	createTableNode,
	createTextNode,
	type ProfileNode,
} from '../../src/profile/nodes';
import { createFootnoteId } from '../../src/profile/references';
import { renderPlainText } from '../../src/exporters/plain-text/renderer';
import { validatedProfile } from '../helpers/profile-fixtures';

let nextId = 100;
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

describe('RFC-5204 Story B plain text renderer', () => {
	test('renders Profile structure with stable readable delimiters', () => {
		const content = createDocumentNode(nodeId(), [
			createHeadingNode(nodeId(), 1, [createTextNode(nodeId(), 'Heading')]),
			createParagraphNode(nodeId(), [
				createTextNode(nodeId(), 'See '),
				createLinkNode(nodeId(), 'https://example.test', [createTextNode(nodeId(), 'source')], 'title'),
				createTextNode(nodeId(), ' '),
				createImageNode(nodeId(), 'image.png', 'diagram'),
				createTextNode(nodeId(), ' '),
				createMathInlineNode(nodeId(), 'x^2'),
				createTextNode(nodeId(), ' '),
				createFootnoteRefNode(nodeId(), 'fn1'),
			]),
			createListNode(nodeId(), false, [
				createListItemNode(nodeId(), [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'item')])]),
			]),
			createBlockquoteNode(nodeId(), [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'quote')])]),
			createCodeBlockNode(nodeId(), 'const x = 1;', 'ts'),
			createMathBlockNode(nodeId(), 'x + y'),
			createTableNode(
				nodeId(),
				[{ section: 'head', cells: ['A', 'B'].map(value => ({ header: true, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), value)])] })) }, { section: 'body', cells: ['1', '2'].map(value => ({ header: false, children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), value)])] })) }],
			),
			createFigureNode(
				nodeId(),
				[createParagraphNode(nodeId(), [createTextNode(nodeId(), 'figure')])],
				[createTextNode(nodeId(), 'caption')],
			),
			createCalloutNode(nodeId(), 'warning', [
				createParagraphNode(nodeId(), [createTextNode(nodeId(), 'alert')]),
			]),
		]);
		const profile = validatedProfile(content, [
			{ id: footnoteId('fn1'), label: '1', content: [createTextNode(nodeId(), 'definition')] },
		]);
		const result = renderPlainText(profile, { includeLinkUrls: true });
		expect(result.output).toContain('# Heading');
		expect(result.output).toContain('source (https://example.test "title")');
		expect(result.output).toContain('[image: diagram]');
		expect(result.output).toContain('x^2');
		expect(result.output).toContain('- item');
		expect(result.output).toContain('> quote');
		expect(result.output).toContain('[code: ts]');
		expect(result.output).toContain('A | B');
		expect(result.output).toContain('Caption: caption');
		expect(result.output).toContain('[WARNING]');
		expect(result.output).toContain('Footnotes\n[1] definition');
		expect(result.output.endsWith('\n')).toBe(true);
	});

	test('revalidates opted-in URLs and preserves unknown children with diagnostics', () => {
		const unknown = {
			kind: 'unknownBlock',
			id: nodeId(),
			reason: 'vendor-widget',
			children: [createParagraphNode(nodeId(), [createTextNode(nodeId(), 'kept')])],
		} as ProfileNode;
		const forged = validatedProfile(
			createDocumentNode(nodeId(), [unknown]),
		);
		const result = renderPlainText(forged);
		expect(result.output).toContain('kept');
		expect(result.diagnostics).toEqual([
			{ code: 'plain-text/unknown-block-fallback', path: '/content/children/0' },
		]);

		const unsafeLinkProfile = {
			...forged,
			content: createDocumentNode(nodeId(), [
				createParagraphNode(nodeId(), [
					createLinkNode(nodeId(), 'javascript:alert(1)', [createTextNode(nodeId(), 'unsafe')]),
				]),
			]),
		};
		const unsafe = renderPlainText(unsafeLinkProfile as typeof forged, { includeLinkUrls: true });
		expect(unsafe.output).toContain('unsafe');
		expect(unsafe.output).not.toContain('javascript:');
		expect(unsafe.diagnostics).toContainEqual({
			code: 'plain-text/link-url-rejected',
			path: '/content/children/0/children/0',
		});
	});

	test('always terminates with exactly one newline, including an empty document', () => {
		const profile = validatedProfile(createDocumentNode(nodeId(), []));
		const result = renderPlainText(profile);
		expect(result.output).toBe('\n');
	});
});
