import { existsSync, readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	INITIAL_BEHAVIOR_DESCRIPTORS,
	initialBehaviorRegistry,
	listInitialBehaviorIds
} from '../../src/profile/behaviors/registry';
import { generateBehaviorMatrixMarkdown, generateInitialBehaviorMatrixMarkdown } from '../../src/profile/behaviors/matrix';
import type { BehaviorRegistry } from '../../src/profile/behaviors/registry';
import type { ProfileNodeKind } from '../../src/profile/nodes';

const EXPECTED_KINDS: readonly ProfileNodeKind[] = [
	'text',
	'document',
	'unknownBlock',
	'unknownInline',
	'heading',
	'paragraph',
	'blockquote',
	'list',
	'listItem',
	'codeBlock',
	'mathBlock',
	'table',
	'figure',
	'media',
	'callout',
	'thematicBreak',
	'emphasis',
	'strong',
	'delete',
	'subscript',
	'superscript',
	'codeInline',
	'mathInline',
	'link',
	'image',
	'break',
	'footnoteRef'
];

describe('RFC-3201 Story B behavior coverage', () => {
	test('registers exactly one descriptor and fixture for every Profile kind', () => {
		const descriptors = initialBehaviorRegistry.listBehaviors();
		expect(descriptors).toHaveLength(EXPECTED_KINDS.length);
		expect(new Set(descriptors.map((descriptor) => descriptor.profileKind))).toEqual(new Set(EXPECTED_KINDS));
		expect(new Set(descriptors.map((descriptor) => descriptor.id)).size).toBe(EXPECTED_KINDS.length);

		for (const kind of EXPECTED_KINDS) {
			const matches = initialBehaviorRegistry.getBehaviorsByKind(kind);
			expect(matches, kind).toHaveLength(1);
			const descriptor = matches[0];
			if (descriptor === undefined) continue;
			expect(descriptor.id).toBe(`behavior.${kind}.default`);
			expect(descriptor.fixtureRefs.length).toBeGreaterThan(0);
			for (const fixtureRef of descriptor.fixtureRefs) {
				expect(existsSync(fixtureRef), fixtureRef).toBe(true);
			}
		}
	});

	test('exposes the complete initial descriptor list in deterministic order', () => {
		const ids = listInitialBehaviorIds();
		expect(ids).toEqual([...ids].sort());
		expect(INITIAL_BEHAVIOR_DESCRIPTORS).toHaveLength(EXPECTED_KINDS.length);
		expect(new Set(INITIAL_BEHAVIOR_DESCRIPTORS.map((descriptor) => descriptor.profileKind))).toEqual(
			new Set(EXPECTED_KINDS)
		);
	});

	test('generates a stable Markdown matrix that matches the checked-in baseline', () => {
		const generated = generateInitialBehaviorMatrixMarkdown();
		const baseline = readFileSync('docs/generated/behavior-matrix.md', 'utf8');
		expect(generated).toBe(baseline);
		expect(generated.endsWith('\n')).toBe(true);
		expect(generated.endsWith('\n\n')).toBe(false);
		expect(generated).toContain(
			'| Behavior ID | Profile Kind | Input Evidence | Allowed Fields | HTML Elements | AST Roles | Fallback | Fixtures |'
		);
		expect(generated.indexOf('behavior.blockquote.default')).toBeLessThan(
			generated.indexOf('behavior.text.default')
		);
	});

	test('matrix generation is driven by registry data and escapes Markdown cell delimiters', () => {
		const singleDescriptor = INITIAL_BEHAVIOR_DESCRIPTORS.find(
			(descriptor) => descriptor.profileKind === 'text'
		);
		expect(singleDescriptor).toBeDefined();
		if (singleDescriptor === undefined) return;

		const syntheticDescriptor = {
			...singleDescriptor,
			htmlProjection: {
				...singleDescriptor.htmlProjection,
				elements: ['text|node', 'line\nnode']
			}
		};
		const result: BehaviorRegistry = {
			listBehaviors: () => [
				syntheticDescriptor
			],
			listBehaviorIds: () => [syntheticDescriptor.id],
			getBehavior: (id) => id === syntheticDescriptor.id ? syntheticDescriptor : undefined,
			getBehaviorsByKind: (kind) => kind === syntheticDescriptor.profileKind ? [syntheticDescriptor] : []
		};
		const matrix = generateBehaviorMatrixMarkdown(result);
		expect(matrix).toContain('text\\|node, line node');
		expect(matrix).not.toContain('line\nnode');
	});
});
