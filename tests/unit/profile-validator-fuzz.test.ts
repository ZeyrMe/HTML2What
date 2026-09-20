import { describe, expect, test } from 'vitest';
import { validateProfileNode, type ProfileValidationIssue } from '../../src/profile/validation/validator';

type UnknownRecord = Record<string, unknown>;

function generatedTree(seed: number, depth: number, width: number): UnknownRecord {
	const node: UnknownRecord = {
		kind: 'unknownBlock',
		id: `n${seed * 10000 + depth + 1}`,
		reason: 'fuzz',
		children: []
	};
	if (depth === 0) return node;
	const children = node.children as UnknownRecord[];
	for (let index = 0; index < width; index += 1) {
		children.push(generatedTree(seed * width + index + 1, depth - 1, width));
	}
	return node;
}

function issueCodes(issues: readonly ProfileValidationIssue[]): readonly string[] {
	return issues.map((entry) => entry.code);
}

describe('RFC-3103 Story C validator fuzz gates', () => {
	test('bounds deterministic wide/deep generated trees by depth and node count', () => {
		for (let seed = 1; seed <= 12; seed += 1) {
			const tree = generatedTree(seed, 7, 3);
			const first = validateProfileNode(tree, { maxDepth: 5, maxNodes: 10000 });
			const second = validateProfileNode(tree, { maxDepth: 5, maxNodes: 10000 });

			expect(issueCodes(first)).toEqual(issueCodes(second));
			expect(issueCodes(first)).toContain('depth-exceeded');
			expect(issueCodes(first).filter((code) => code === 'node-count-exceeded')).toHaveLength(0);
			expect(first.length).toBeLessThan(1000);
		}
	});

	test('reports one node-count gate and stops traversal after the configured budget', () => {
		const tree = generatedTree(7, 4, 4);
		const issues = validateProfileNode(tree, { maxDepth: 99, maxNodes: 10 });
		const countIssues = issues.filter((entry) => entry.code === 'node-count-exceeded');

		expect(countIssues).toHaveLength(1);
		expect(countIssues[0]?.path).toMatch(/^\$\/children/);
		expect(issues.length).toBeLessThan(20);
	});

	test('does not throw on cyclic input when depth and node gates are enabled', () => {
		const children: UnknownRecord[] = [];
		const cycle: UnknownRecord = { kind: 'unknownBlock', id: 'n1', reason: 'cycle', children };
		children.push(cycle);

		expect(() => validateProfileNode(cycle, { maxDepth: 8, maxNodes: 20 })).not.toThrow();
		const issues = validateProfileNode(cycle, { maxDepth: 8, maxNodes: 20 });
		expect(issueCodes(issues)).toContain('depth-exceeded');
		expect(issues.length).toBeLessThan(20);
	});

	test('invalid limits fall back to bounded defaults instead of disabling gates', () => {
		const tree = generatedTree(3, 2, 2);
		expect(validateProfileNode(tree, { maxDepth: 0, maxNodes: 0 })).toEqual([]);
		expect(validateProfileNode(tree, { maxDepth: Number.NaN, maxNodes: Number.POSITIVE_INFINITY })).toEqual([]);
	});
});
