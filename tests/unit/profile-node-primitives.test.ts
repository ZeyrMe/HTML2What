import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	createDocumentNode,
	createNodeId,
	createSourceLocation,
	createTextNode,
	createUnknownBlockNode,
	createUnknownInlineNode,
	isProfileNodeKind,
	isValidNodeId,
	normalizeProfileNodeKind,
	type ProfileNode
} from '../../src/profile/nodes';

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-3101 Story A profile node primitives', () => {
	test('validates canonical NodeId values without accepting raw DOM ids', () => {
		expect(isValidNodeId('n1')).toBe(true);
		expect(isValidNodeId('n42')).toBe(true);
		for (const value of ['', 'n0', 'n01', 'node-1', 'article']) {
			const result = createNodeId(value);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.code).toBe('invalid-node-id');
		}
	});

	test('freezes and copies source locations and node children', () => {
		const source = { startLine: 1, startColumn: 2, endLine: 1, endColumn: 8 };
		const locationResult = createSourceLocation(source);
		expect(locationResult.ok).toBe(true);
		if (!locationResult.ok) return;
		expect(Object.isFrozen(locationResult.location)).toBe(true);
		expect(locationResult.location).toEqual(source);

		const text = createTextNode(nodeId('n1'), 'hello', locationResult.location);
		const children: ProfileNode[] = [text];
		const document = createDocumentNode(nodeId('n2'), children);
		children.push(createTextNode(nodeId('n3'), 'late'));

		expect(Object.isFrozen(text)).toBe(true);
		expect(Object.isFrozen(document)).toBe(true);
		expect(Object.isFrozen(document.children)).toBe(true);
		expect(document.children).toHaveLength(1);
		expect('children' in text).toBe(false);
	});

	test('rejects invalid source spans with stable errors', () => {
		const invalid = [
			{ startLine: 0, startColumn: 1, endLine: 1, endColumn: 1 },
			{ startLine: 1, startColumn: 0, endLine: 1, endColumn: 1 },
			{ startLine: 2, startColumn: 1, endLine: 1, endColumn: 1 },
			{ startLine: 1, startColumn: 3, endLine: 1, endColumn: 2 }
		];
		for (const value of invalid) {
			const result = createSourceLocation(value);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.code).toBe('invalid-source-location');
		}
	});

	test('keeps unknown block and inline degradation semantic and serializable', () => {
		const text = createTextNode(nodeId('n1'), 'fallback');
		const block = createUnknownBlockNode(nodeId('n2'), 'unsupported-element', [text]);
		const inline = createUnknownInlineNode(nodeId('n3'), 'unsupported-inline', [text]);

		expect(block.kind).toBe('unknownBlock');
		expect(inline.kind).toBe('unknownInline');
		expect(block.children).toEqual([text]);
		expect(inline.children).toEqual([text]);
		expect(JSON.parse(JSON.stringify(block))).toEqual({
			kind: 'unknownBlock',
			id: 'n2',
			reason: 'unsupported-element',
			children: [{ kind: 'text', id: 'n1', value: 'fallback' }]
		});
	});

	test('provides a closed kind guard and exhaustive round trip', () => {
		const kinds = ['text', 'document', 'unknownBlock', 'unknownInline'] as const;
		for (const kind of kinds) {
			expect(isProfileNodeKind(kind)).toBe(true);
			expect(normalizeProfileNodeKind(kind)).toBe(kind);
		}
		expect(isProfileNodeKind('not-a-profile-kind')).toBe(false);
	});

	test('is DOM-free at the module boundary', () => {
		const source = readFileSync('src/profile/nodes.ts', 'utf8');
		expect(source).not.toMatch(/^\s*import\s/m);
		expect(source).not.toMatch(/from\s+['"][^'"]*dom[^'"]*['"]/i);
	});
});
