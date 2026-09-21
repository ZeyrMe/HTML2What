import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { initialBehaviorRegistry } from '../../src/profile/behaviors/registry';
import {
	buildBuiltinCapabilityMatrix,
	BUILTIN_CAPABILITY_CLAIMS,
	CAPABILITY_FORMATS,
	type BuiltinBehaviorSeed,
} from '../../src/exporter-capabilities';
import { builtinCapabilityRegistry } from '../../src/exporter-capabilities';

const behaviors = initialBehaviorRegistry.listBehaviors();
const behaviorIds = behaviors.map((behavior) => behavior.id);
const behaviorKinds = new Set(behaviors.map((behavior) => behavior.profileKind));

describe('RFC-5201 Story B built-in exporter capability coverage', () => {
	test('covers every registered behavior in every built-in format exactly once', () => {
		const descriptors = builtinCapabilityRegistry.listCapabilities();
		expect(CAPABILITY_FORMATS).toHaveLength(6);
		expect(descriptors).toHaveLength(behaviors.length * CAPABILITY_FORMATS.length);

		const keys = descriptors.map((descriptor) => `${descriptor.format}::${descriptor.behaviorId}`);
		expect(new Set(keys).size).toBe(keys.length);
		for (const behaviorId of behaviorIds) {
			for (const format of CAPABILITY_FORMATS) {
				expect(builtinCapabilityRegistry.getCapability(format, behaviorId)).toBeDefined();
			}
		}
		expect(builtinCapabilityRegistry.listFormats()).toEqual(
			[...CAPABILITY_FORMATS].sort()
		);
	});

	test('claim table matches the complete behavior-kind closed set', () => {
		for (const format of CAPABILITY_FORMATS) {
			expect(new Set(Object.keys(BUILTIN_CAPABILITY_CLAIMS[format]))).toEqual(behaviorKinds);
		}
	});

	test('every descriptor has a real fixture and a complete fallback/loss contract', () => {
		for (const descriptor of builtinCapabilityRegistry.listCapabilities()) {
			expect(descriptor.fixtureRefs.length).toBeGreaterThan(0);
			for (const fixtureRef of descriptor.fixtureRefs) {
				expect(fixtureRef.startsWith('tests/fixtures/')).toBe(true);
				expect(existsSync(resolve(process.cwd(), fixtureRef))).toBe(true);
			}
			expect(descriptor.fallback.summary.trim().length).toBeGreaterThan(0);
			expect(['plain-text', 'html-passthrough', 'omit']).toContain(descriptor.fallback.strategy);
			if (descriptor.level === 'exact') {
				expect(descriptor.lossDetails).toEqual([]);
			} else {
				expect(descriptor.lossDetails.length).toBeGreaterThan(0);
				expect(descriptor.lossDetails.every((detail) => detail.trim().length > 0)).toBe(true);
			}
		}
	});

	test('legacy Markdown claims native Profile semantics as exact', () => {
		for (const behaviorId of [
			'behavior.mathBlock.default',
			'behavior.mathInline.default',
			'behavior.callout.default',
			'behavior.table.default',
			'behavior.footnoteRef.default',
		]) {
			const descriptor = builtinCapabilityRegistry.getCapability('markdown', behaviorId);
			expect(descriptor?.level).toBe('exact');
			expect(descriptor?.lossDetails).toEqual([]);
		}
	});

	test('matrix output is deeply frozen and deterministically ordered', () => {
		const first = builtinCapabilityRegistry.listCapabilities();
		const second = builtinCapabilityRegistry.listCapabilities();
		expect(first).toBe(second);
		expect(Object.isFrozen(builtinCapabilityRegistry)).toBe(true);
		expect(Object.isFrozen(first)).toBe(true);
		expect(first.every((descriptor) => Object.isFrozen(descriptor))).toBe(true);
		expect(first.every((descriptor) => Object.isFrozen(descriptor.fallback))).toBe(true);
		expect(first.every((descriptor) => Object.isFrozen(descriptor.lossDetails))).toBe(true);
		expect(first.every((descriptor) => Object.isFrozen(descriptor.fixtureRefs))).toBe(true);
		expect(first.map((descriptor) => `${descriptor.format}::${descriptor.behaviorId}`)).toEqual(
			[...first]
				.map((descriptor) => `${descriptor.format}::${descriptor.behaviorId}`)
				.sort()
		);
	});

	test('new behavior coverage fails closed with one issue per format', () => {
		const seeds: BuiltinBehaviorSeed[] = behaviors.map((behavior) => ({
			id: behavior.id,
			fixtureRefs: behavior.fixtureRefs,
		}));
		const fixtureRefs = seeds[0]?.fixtureRefs ?? [];
		seeds.push({ id: 'behavior.synthetic.default', fixtureRefs });
		const result = buildBuiltinCapabilityMatrix(seeds);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		const missing = result.issues.filter((issue) => issue.code === 'missing-format-claim');
		expect(missing).toHaveLength(CAPABILITY_FORMATS.length);
	});
});
