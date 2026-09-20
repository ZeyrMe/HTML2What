import { existsSync, readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import {
	STORY_A_BEHAVIOR_DESCRIPTORS,
	createBehaviorRegistry,
	defaultBehaviorRegistry
} from '../../src/profile/behaviors/registry';
import type { BehaviorDescriptor } from '../../src/profile/behaviors/types';

function copyDescriptor(source: BehaviorDescriptor): BehaviorDescriptor {
	return {
		id: source.id,
		profileKind: source.profileKind,
		inputEvidence: { evidence: [...source.inputEvidence.evidence] },
		allowedFields: [...source.allowedFields],
		htmlProjection: {
			elements: [...source.htmlProjection.elements],
			summary: source.htmlProjection.summary
		},
		astProjection: {
			roles: [...source.astProjection.roles],
			summary: source.astProjection.summary
		},
		fallback: { ...source.fallback },
		fixtureRefs: [...source.fixtureRefs]
	};
}

function replaceRuntimeField(
	descriptor: BehaviorDescriptor,
	field: keyof BehaviorDescriptor,
	value: unknown
): BehaviorDescriptor {
	const copy = copyDescriptor(descriptor);
	Object.defineProperty(copy, field, {
		configurable: true,
		enumerable: true,
		writable: true,
		value
	});
	return copy;
}

function issueCodes(descriptors: readonly BehaviorDescriptor[]): readonly string[] {
	const result = createBehaviorRegistry(descriptors);
	return result.ok ? [] : result.issues.map((issue) => issue.code);
}

function descriptorAt(index: number): BehaviorDescriptor {
	const descriptor = STORY_A_BEHAVIOR_DESCRIPTORS[index];
	if (descriptor === undefined) throw new Error(`missing Story A descriptor at index ${index}`);
	return descriptor;
}

describe('RFC-3201 Story A behavior registry', () => {
	test('registers the minimal text, paragraph, and heading descriptors in stable order', () => {
		expect(defaultBehaviorRegistry.listBehaviorIds()).toEqual([
			'behavior.heading.default',
			'behavior.paragraph.default',
			'behavior.text.default'
		]);

		const reordered = [
			copyDescriptor(descriptorAt(2)),
			copyDescriptor(descriptorAt(0)),
			copyDescriptor(descriptorAt(1))
		];
		const result = createBehaviorRegistry(reordered);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		expect(result.registry.listBehaviorIds()).toEqual(defaultBehaviorRegistry.listBehaviorIds());
		expect(result.registry.listBehaviors()).toEqual(defaultBehaviorRegistry.listBehaviors());
	});

	test('rejects duplicate IDs, unknown kinds, and missing fallback data', () => {
		const heading = descriptorAt(0);
		expect(issueCodes([heading, copyDescriptor(heading)])).toContain('duplicate-behavior-id');

		const unknownKind = replaceRuntimeField(
			replaceRuntimeField(heading, 'id', 'behavior.video.default'),
			'profileKind',
			'video'
		);
		expect(issueCodes([unknownKind])).toEqual(['invalid-profile-kind']);

		const missingFallback = replaceRuntimeField(heading, 'fallback', undefined);
		expect(issueCodes([missingFallback])).toEqual([
			'invalid-fallback-strategy',
			'empty-fallback-summary'
		]);
	});

	test('copies and deeply freezes registered descriptors and lookup collections', () => {
		const source = STORY_A_BEHAVIOR_DESCRIPTORS.map(copyDescriptor);
		const result = createBehaviorRegistry(source);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		const behaviors = result.registry.listBehaviors();
		const ids = result.registry.listBehaviorIds();
		const heading = result.registry.getBehavior('behavior.heading.default');
		const headingByKind = result.registry.getBehaviorsByKind('heading');

		expect(Object.isFrozen(result.registry)).toBe(true);
		expect(Object.isFrozen(behaviors)).toBe(true);
		expect(Object.isFrozen(ids)).toBe(true);
		expect(Object.isFrozen(headingByKind)).toBe(true);
		expect(heading).toBe(headingByKind[0]);
		expect(Object.isFrozen(heading)).toBe(true);
		expect(Object.isFrozen(heading?.inputEvidence)).toBe(true);
		expect(Object.isFrozen(heading?.inputEvidence.evidence)).toBe(true);
		expect(Object.isFrozen(heading?.htmlProjection.elements)).toBe(true);
		expect(Object.isFrozen(heading?.fixtureRefs)).toBe(true);
		expect(Object.isFrozen(source)).toBe(false);
		expect(Object.isFrozen(source[0])).toBe(false);
	});

	test('keeps descriptors pure data and every Story A fixture reference resolvable', () => {
		const descriptors = defaultBehaviorRegistry.listBehaviors();
		expect(JSON.parse(JSON.stringify(descriptors))).toEqual(descriptors);

		for (const descriptor of descriptors) {
			expect(descriptor.inputEvidence.evidence.length).toBeGreaterThan(0);
			expect(descriptor.allowedFields.length).toBeGreaterThan(0);
			expect(descriptor.fallback.strategy.length).toBeGreaterThan(0);
			expect(descriptor.fixtureRefs.length).toBeGreaterThan(0);
			for (const fixtureRef of descriptor.fixtureRefs) {
				expect(existsSync(fixtureRef), fixtureRef).toBe(true);
			}
		}
	});

	test('does not import handlers, DOM implementations, rules, canonicalizers, or exporters', () => {
		const source = [
			readFileSync('src/profile/behaviors/types.ts', 'utf8'),
			readFileSync('src/profile/behaviors/registry.ts', 'utf8')
		].join('\n');

		expect(source).not.toMatch(/from\s+['"][^'"]*(?:handler|canonical|exporter|rules?)[^'"]*['"]/i);
		expect(source).not.toMatch(/from\s+['"][^'"]*(?:linkedom|jsdom|\/dom(?:\/|['"]))[^'"]*['"]/i);
		expect(source).not.toMatch(/\b(?:document|window)\s*\./);
	});
});
