import { describe, expect, test } from 'vitest';
import type { CanonicalDomNode, DomCanonicalizerAdapter } from '../../src/stages/normalize/dom-adapter';
import { createDefinedFallback } from '../../src/stages/normalize/fallback';
import {
	ABSOLUTE_CANONICAL_LIMIT_CEILINGS,
	DEFAULT_CANONICAL_LIMITS,
	resolveCanonicalLimits
} from '../../src/stages/normalize/canonical-limits';
import {
	canonicalizeProfile,
	type CanonicalizationIssue
} from '../../src/stages/normalize/profile-canonicalizer';

function element(tagName: string, childNodes: readonly CanonicalDomNode[] = []): CanonicalDomNode {
	return Object.freeze({
		kind: 'element',
		tagName,
		text: undefined,
		childNodes: Object.freeze([...childNodes]),
		location: undefined
	});
}

function text(value: string): CanonicalDomNode {
	return Object.freeze({
		kind: 'text',
		tagName: undefined,
		text: value,
		childNodes: Object.freeze([]),
		location: undefined
	});
}

function run(root: CanonicalDomNode, limits: Record<string, number>, withFallback = true) {
	const fallback = createDefinedFallback({ limits });
	const adapter: DomCanonicalizerAdapter<CanonicalDomNode> = { adapt: (node) => node };
	const result = canonicalizeProfile(root, adapter, {
		limits,
		...(withFallback ? { onUnknownNode: fallback.handle } : {})
	});
	return { fallback, result };
}

function issueCodes(issues: readonly CanonicalizationIssue[]): readonly string[] {
	return issues.map((issue) => issue.code);
}

describe('RFC-3203 Story C canonicalization resource limits', () => {
	test('clamps hostile limit overrides to immutable absolute ceilings', () => {
		const resolved = resolveCanonicalLimits({
			maxDepth: Number.MAX_SAFE_INTEGER,
			maxNodes: Number.MAX_SAFE_INTEGER,
			maxTextLength: Number.MAX_SAFE_INTEGER,
			maxIssues: Number.MAX_SAFE_INTEGER,
			maxIssueMessageLength: Number.MAX_SAFE_INTEGER
		});

		expect(resolved).toEqual(ABSOLUTE_CANONICAL_LIMIT_CEILINGS);
		expect(Object.isFrozen(DEFAULT_CANONICAL_LIMITS)).toBe(true);
		expect(Object.isFrozen(ABSOLUTE_CANONICAL_LIMIT_CEILINGS)).toBe(true);
	});

	test('stops deep unknown trees without stack overflow and emits a readable validator-safe summary', () => {
		let nested = text('deep content');
		for (let index = 0; index < 2_000; index += 1) {
			nested = element('x-deep', [nested]);
		}

		const { result } = run(element('root', [nested]), {
			maxDepth: 8,
			maxNodes: 10_000,
			maxTextLength: 100_000,
			maxIssues: 50,
			maxIssueMessageLength: 160
		});

		expect(result.exceededLimits).toContain('resource-depth-exceeded');
		expect(issueCodes(result.issues)).toContain('resource-depth-exceeded');
		expect(result.root.children.some((node) => node.kind === 'unknownBlock' && node.reason === 'resource-limits-exceeded')).toBe(true);
		expect(JSON.stringify(result.profile)).toContain('Content truncated: canonicalization stopped early');
		expect(result.validation.ok).toBe(true);
		expect(result.issues.every((issue) => issue.message.length <= 160)).toBe(true);
	});

	test('bounds wide trees before unbounded allocation and never returns an empty document', () => {
		const wide = element('root', Array.from({ length: 500 }, (_, index) => text(`item-${index}`)));
		const { result } = run(wide, {
			maxDepth: 32,
			maxNodes: 12,
			maxTextLength: 100_000,
			maxIssues: 20,
			maxIssueMessageLength: 160
		}, false);

		expect(result.exceededLimits).toContain('resource-node-count-exceeded');
		expect(issueCodes(result.issues)).toContain('resource-node-count-exceeded');
		expect(result.root.children.length).toBeGreaterThan(0);
		expect(result.root.children.at(-1)).toMatchObject({
			kind: 'unknownBlock',
			reason: 'resource-limits-exceeded'
		});
		expect(result.validation.ok).toBe(true);
	});

	test('terminates on cyclic pseudo DOM nodes, including the fallback scan', () => {
		const children: CanonicalDomNode[] = [];
		const cycle: CanonicalDomNode = Object.freeze({
			kind: 'element',
			tagName: 'x-cycle',
			text: undefined,
			childNodes: children,
			location: undefined
		});
		children.push(cycle);

		const { result } = run(element('root', [cycle]), {
			maxDepth: 12,
			maxNodes: 40,
			maxTextLength: 2_000,
			maxIssues: 20,
			maxIssueMessageLength: 160
		});

		expect(result.exceededLimits.length).toBeGreaterThan(0);
		expect(result.root.children.length).toBeGreaterThan(0);
		expect(result.validation.ok).toBe(true);
	});

	test('truncates giant text and code payloads with a typed text-volume issue', () => {
		const giant = 'x'.repeat(20_000);
		const code = element('pre', [text(giant)]);
		const { result } = run(element('root', [text(giant), code]), {
			maxDepth: 32,
			maxNodes: 100,
			maxTextLength: 128,
			maxIssues: 20,
			maxIssueMessageLength: 160
		}, false);

		expect(result.exceededLimits).toContain('resource-text-volume-exceeded');
		expect(issueCodes(result.issues)).toContain('resource-text-volume-exceeded');
		expect(JSON.stringify(result.profile).length).toBeLessThan(5_000);
		expect(result.validation.ok).toBe(true);
	});

	test('caps diagnostic floods and reports suppressed issue volume', () => {
		const flood = element('root', Array.from({ length: 100 }, () => element('x-unknown')));
		const { result } = run(flood, {
			maxDepth: 32,
			maxNodes: 1_000,
			maxTextLength: 100_000,
			maxIssues: 3,
			maxIssueMessageLength: 120
		}, false);

		expect(result.issues.length).toBeLessThanOrEqual(4);
		expect(issueCodes(result.issues)).toContain('resource-issue-count-exceeded');
		expect(result.issues.every((issue) => issue.message.length <= 120)).toBe(true);
		expect(result.validation.ok).toBe(true);
	});
});
