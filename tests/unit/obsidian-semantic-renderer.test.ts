import { describe, expect, test } from 'vitest';
import {
	createCalloutNode,
	createDocumentNode,
	createFootnoteRefNode,
	createMathBlockNode,
	createMathInlineNode,
	createNodeId,
	createParagraphNode,
	createTextNode
} from '../../src/profile/nodes';
import { createFootnoteId } from '../../src/profile/references';
import {
	isObsidianCalloutKind,
	mapObsidianCalloutKind,
	renderObsidianSemantic
} from '../../src/exporters/obsidian/semantic-renderer';
import type { ValidatedDocumentProfile } from '../../src/exporters/contracts';
import { validatedProfile } from '../helpers/profile-fixtures';

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

function footnoteId(value: string) {
	const result = createFootnoteId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-5203 Story A Obsidian semantic renderer', () => {
	test('maps the closed callout vocabulary and fails closed for unknown values', () => {
		expect(isObsidianCalloutKind('faq')).toBe(true);
		expect(mapObsidianCalloutKind('faq')).toEqual({ kind: 'faq', degraded: false });
		expect(mapObsidianCalloutKind('not-a-callout')).toEqual({ kind: 'note', degraded: true });
		expect(Object.isFrozen(mapObsidianCalloutKind('note'))).toBe(true);
	});

	test('renders callout, display/inline math, and one resolved footnote definition', () => {
		const footnote = footnoteId('fn1');
		const content = createDocumentNode(nodeId('n1'), [
			createCalloutNode(nodeId('n2'), 'warning', [
				createParagraphNode(nodeId('n3'), [createTextNode(nodeId('n4'), 'Caution')])
			]),
			createParagraphNode(nodeId('n5'), [
				createMathInlineNode(nodeId('n6'), 'x^2'),
				createTextNode(nodeId('n7'), ' see '),
				createFootnoteRefNode(nodeId('n8'), 'fn1'),
				createTextNode(nodeId('n11'), ' again '),
				createFootnoteRefNode(nodeId('n12'), 'fn1')
			]),
			createMathBlockNode(nodeId('n9'), '\\int_0^1 x dx')
		]);
		const profile = validatedProfile(content, [
			{ id: footnote, label: '1', content: [createTextNode(nodeId('n10'), 'source')] }
		]);

		const result = renderObsidianSemantic(profile);
		expect(result.output).toContain('> [!warning]\n> Caution');
		expect(result.output).toContain('$x^2$');
		expect(result.output).toContain('[^1]');
		expect(result.output.match(/\[\^1\]/g)).toHaveLength(3);
		expect(result.output).toContain('$$\n\\int_0^1 x dx\n$$');
		expect(result.output).toContain('[^1]: source');
		expect(result.diagnostics).toEqual([]);
		expect(result.capabilities.find((entry) => entry.kind === 'callout')?.level).toBe('exact');
	});

	test('preserves a dangling footnote reference with a diagnostic', () => {
		const base = validatedProfile(createDocumentNode(nodeId('n20'), []));
		const content = createDocumentNode(nodeId('n21'), [
			createParagraphNode(nodeId('n22'), [createFootnoteRefNode(nodeId('n23'), 'missing')])
		]);
		const result = renderObsidianSemantic({
			...base,
			content
		} as ValidatedDocumentProfile);

		expect(result.output).toBe('[^missing]');
		expect(result.diagnostics).toEqual([
			{ code: 'obsidian-md/footnote-ref-without-definition', path: '/content/children/0/children/0' }
		]);
	});
});
