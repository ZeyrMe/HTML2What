import { describe, expect, test } from 'vitest';
import { initialBehaviorRegistry } from '../../src/profile/behaviors/registry';
import {
	assertValidCapabilities,
	createCapabilityRegistry,
	type CapabilityDescriptor,
	validateCapabilityDescriptor,
} from '../../src/exporters/capabilities/registry';

const behaviorIds = initialBehaviorRegistry.listBehaviorIds();

function firstBehaviorId(): string {
	const first = behaviorIds[0];
	if (first === undefined) throw new Error('expected at least one registered behavior');
	return first;
}

const behaviorId = firstBehaviorId();

function descriptor(overrides: Partial<CapabilityDescriptor> = {}): CapabilityDescriptor {
	return {
		format: 'markdown',
		behaviorId,
		level: 'exact',
		granularity: 'behavior',
		fallback: { strategy: 'plain-text', summary: 'Preserve readable text if native rendering is unavailable.' },
		lossDetails: [],
		fixtureRefs: ['tests/fixtures/author-contact-block.html'],
		...overrides,
	};
}

describe('RFC-5201 Story A exporter capability descriptor schema', () => {
	test('accepts a valid behavior descriptor and exposes immutable deterministic queries', () => {
		const input = descriptor();
		const result = createCapabilityRegistry([input], { knownBehaviorIds: behaviorIds });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const registered = result.registry.getCapability('markdown', behaviorId);
		expect(registered).toBeDefined();
		if (registered === undefined) return;
		expect(registered).not.toBe(input);
		expect(registered).toEqual(input);
		expect(Object.isFrozen(result.registry)).toBe(true);
		expect(Object.isFrozen(registered)).toBe(true);
		expect(Object.isFrozen(registered.fallback)).toBe(true);
		expect(Object.isFrozen(registered.lossDetails)).toBe(true);
		expect(Object.isFrozen(registered.fixtureRefs)).toBe(true);
		expect(result.registry.listCapabilities().map((entry) => entry.behaviorId)).toEqual([behaviorId]);
		expect(result.registry.getCapabilitiesByFormat('markdown')).toHaveLength(1);
		expect(result.registry.getCapabilitiesByBehavior(behaviorId)).toHaveLength(1);
	});

	test('accepts feature-granular approximate capabilities with explicit loss details', () => {
		const result = createCapabilityRegistry([
			descriptor({
				level: 'approximate',
				granularity: 'feature',
				featureKey: 'feature.table-span',
				fallback: { strategy: 'html-passthrough', summary: 'Preserve the table as readable HTML.' },
				lossDetails: ['Column span is flattened in this format.'],
			}),
		], { knownBehaviorIds: behaviorIds });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.registry.listCapabilities()[0]?.featureKey).toBe('feature.table-span');
	});

	test.each([
		['invalid level', descriptor({ level: 'partial' as CapabilityDescriptor['level'] }), 'invalid-capability-level'],
		['unknown behavior', descriptor({ behaviorId: 'behavior.unknown.default' }), 'unknown-behavior-id'],
		['approximate without loss', descriptor({ level: 'approximate', lossDetails: [] }), 'empty-loss-details'],
		['exact with loss', descriptor({ lossDetails: ['Unexpected loss'] }), 'loss-details-on-exact'],
		['invalid fallback strategy', descriptor({ fallback: { strategy: 'unknown' as never, summary: 'Fallback.' } }), 'invalid-fallback-strategy'],
		['missing fixture refs', descriptor({ fixtureRefs: [] }), 'empty-fixture-refs'],
		['invalid feature key', descriptor({ granularity: 'feature', featureKey: 'table-span' }), 'invalid-feature-key'],
	] as const)('rejects %s with issue code', (_label, value, code) => {
		const issues = validateCapabilityDescriptor(value, behaviorIds);
		expect(issues.map((issue) => issue.code)).toContain(code);
	});

	test('rejects a descriptor with no fallback object', () => {
		const missingFallback = descriptor();
		Reflect.deleteProperty(missingFallback, 'fallback');
		const issues = validateCapabilityDescriptor(missingFallback, behaviorIds);
		expect(issues.map((issue) => issue.code)).toContain('missing-fallback');
	});

	test('rejects duplicate format/behavior keys and unknown injected behavior ids', () => {
		const duplicate = createCapabilityRegistry([descriptor(), descriptor()], { knownBehaviorIds: behaviorIds });
		expect(duplicate.ok).toBe(false);
		if (duplicate.ok) return;
		expect(duplicate.issues.map((issue) => issue.code)).toContain('duplicate-capability-key');
		const invalidKnownIds = createCapabilityRegistry([descriptor()], { knownBehaviorIds: [behaviorId, behaviorId] });
		expect(invalidKnownIds.ok).toBe(false);
		if (invalidKnownIds.ok) return;
		expect(invalidKnownIds.issues.map((issue) => issue.code)).toContain('invalid-known-behavior-ids');
	});

	test('throwing validation wrapper is fail-closed', () => {
		expect(() => assertValidCapabilities([descriptor({ level: 'unsupported', lossDetails: [] })], { knownBehaviorIds: behaviorIds })).toThrowError(/empty-loss-details/);
	});
});
