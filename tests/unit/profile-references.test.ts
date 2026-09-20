import { describe, expect, test } from 'vitest';
import {
	createFootnoteId,
	createReferenceIndex,
	createProfileId,
	serializeReferenceIndex,
	type FootnoteDefinitionInput,
	type FootnoteReferenceInput
} from '../../src/profile/references';
import { createNodeId, createTextNode } from '../../src/profile/nodes';

function footnoteId(value: string) {
	const result = createFootnoteId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

function nodeId(value: string) {
	const result = createNodeId(value);
	if (!result.ok) throw new Error(result.error.message);
	return result.id;
}

describe('RFC-3102 Story C profile references', () => {
	test('indexes one-to-many references in stable definition and occurrence order', () => {
		const definitions: FootnoteDefinitionInput[] = [
			{ id: footnoteId('fn10'), label: '10', content: [createTextNode(nodeId('n10'), 'ten')] },
			{ id: footnoteId('fn2'), label: '2', content: [createTextNode(nodeId('n2'), 'two')] }
		];
		const references: FootnoteReferenceInput[] = [
			{ definitionId: footnoteId('fn10'), nodeId: nodeId('n3') },
			{ definitionId: footnoteId('fn2'), nodeId: nodeId('n4') },
			{ definitionId: footnoteId('fn2'), nodeId: nodeId('n5') }
		];
		const result = createReferenceIndex(definitions, references);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		expect(result.index.definitions.map((definition) => definition.id)).toEqual(['fn2', 'fn10']);
		expect(result.index.references.map((reference) => [reference.definitionId, reference.nodeId, reference.occurrence])).toEqual([
			['fn2', 'n4', 0],
			['fn2', 'n5', 1],
			['fn10', 'n3', 0]
		]);
		expect(result.index.unreferencedDefinitionIds).toEqual([]);
		expect(result.index.referencesByDefinition.get(footnoteId('fn2'))).toHaveLength(2);
	});

	test('reports duplicate definitions and dangling references with paths', () => {
		const duplicate = footnoteId('fn1');
		const result = createReferenceIndex(
			[
				{ id: duplicate, content: [] },
				{ id: duplicate, content: [] }
			],
			[{ definitionId: footnoteId('fn9'), nodeId: nodeId('n1') }]
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors).toEqual([
				{
					code: 'duplicate-footnote-definition',
					path: 'definitions[1]',
					id: 'fn1',
					message: expect.stringContaining('duplicate')
				},
				{
					code: 'dangling-footnote-reference',
					path: 'references[0]',
					id: 'fn9',
					message: expect.stringContaining('undefined')
				}
			]);
		}
	});

	test('freezes the index and preserves unreferenced definitions', () => {
		const content = [createTextNode(nodeId('n20'), 'definition')];
		const result = createReferenceIndex(
			[{ id: footnoteId('fn20'), content }],
			[]
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		content.push(createTextNode(nodeId('n21'), 'late'));

		expect(Object.isFrozen(result.index)).toBe(true);
		expect(Object.isFrozen(result.index.definitions)).toBe(true);
		expect(Object.isFrozen(result.index.definitions[0])).toBe(true);
		expect(Object.isFrozen(result.index.references)).toBe(true);
		expect(Object.isFrozen(result.index.unreferencedDefinitionIds)).toBe(true);
		expect(result.index.unreferencedDefinitionIds).toEqual(['fn20']);
		expect(result.index.definitions[0]?.content).toHaveLength(1);
	});

	test('serializes an acyclic, deterministic index and brands IDs', () => {
		const definitionId = footnoteId('fn1');
		const result = createReferenceIndex(
			[{ id: definitionId, label: '1', content: [] }],
			[{ definitionId, nodeId: nodeId('n1') }]
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const serialized = serializeReferenceIndex(result.index);
		expect(JSON.parse(serialized).referencesByDefinition.fn1).toHaveLength(1);
		expect(serialized).toBe(serializeReferenceIndex(result.index));
		expect(createProfileId('p1').ok).toBe(true);
	});
});
