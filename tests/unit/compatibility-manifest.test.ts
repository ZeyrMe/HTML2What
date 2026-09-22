import { describe, expect, test } from 'vitest';
import {
	COMPATIBILITY_MANIFEST_FIELDS,
	CURRENT_COMPATIBILITY_MANIFEST,
	createCompatibilityManifest,
	parseCompatibilityManifest,
	serializeCompatibilityManifest,
	type CompatibilityManifest
} from '../../src/public/compatibility/manifest';

const validInput: Record<string, unknown> = {
	packageVersion: '0.19.4',
	profileSchema: { major: 1, minor: 0, minCompatibleMinor: 0 },
	handlerAbi: 1,
	ruleCompilerAbi: 1,
	ruleEngineAbi: 1,
	exporterCapabilityVersion: { major: 1, minor: 0 }
};

describe('RFC-5303 Story A compatibility manifest', () => {
	test('publishes independent version dimensions and a frozen current manifest', () => {
		expect(CURRENT_COMPATIBILITY_MANIFEST.packageVersion).toMatch(/^\d+\.\d+\.\d+$/);
		expect(CURRENT_COMPATIBILITY_MANIFEST.profileSchema).toEqual({ major: 1, minor: 0, minCompatibleMinor: 0 });
		expect(CURRENT_COMPATIBILITY_MANIFEST.handlerAbi).toBe(1);
		expect(CURRENT_COMPATIBILITY_MANIFEST.ruleCompilerAbi).toBe(1);
		expect(CURRENT_COMPATIBILITY_MANIFEST.ruleEngineAbi).toBe(1);
		expect(Object.isFrozen(CURRENT_COMPATIBILITY_MANIFEST)).toBe(true);
		expect(COMPATIBILITY_MANIFEST_FIELDS).toEqual([
			'packageVersion',
			'profileSchema',
			'handlerAbi',
			'ruleCompilerAbi',
			'ruleEngineAbi',
			'exporterCapabilityVersion'
		]);
	});

	test('constructs, freezes, parses, and serializes deterministically', () => {
		const result = createCompatibilityManifest(validInput);
		expect(result).toMatchObject({ ok: true });
		if (!result.ok) return;
		const manifest: CompatibilityManifest = result.value;
		expect(Object.isFrozen(manifest)).toBe(true);
		expect(Object.isFrozen(manifest.profileSchema)).toBe(true);
		expect(Object.isFrozen(manifest.exporterCapabilityVersion)).toBe(true);
		const serialized = serializeCompatibilityManifest(manifest);
		expect(serialized).toBe(
			'{"packageVersion":"0.19.4","profileSchema":{"major":1,"minor":0,"minCompatibleMinor":0},"handlerAbi":1,"ruleCompilerAbi":1,"ruleEngineAbi":1,"exporterCapabilityVersion":{"major":1,"minor":0}}'
		);
		expect(serializeCompatibilityManifest(manifest)).toBe(serialized);
		expect(parseCompatibilityManifest(serialized)).toEqual(result);
	});

	test('rejects unknown fields and future or malformed dimensions', () => {
		const unknown = createCompatibilityManifest({ ...validInput, extra: true });
		expect(unknown).toMatchObject({ ok: false, error: { reason: 'undeclared-field' } });
		const future = createCompatibilityManifest({ ...validInput, profileSchema: { major: 2, minor: 0, minCompatibleMinor: 0 } });
		expect(future).toMatchObject({ ok: false, error: { reason: 'unsupported-profile-major' } });
		const malformed = createCompatibilityManifest({ ...validInput, packageVersion: '0.19' });
		expect(malformed).toMatchObject({ ok: false, error: { reason: 'invalid-package-version' } });
		expect(parseCompatibilityManifest('{"packageVersion":')).toMatchObject({ ok: false, error: { reason: 'invalid-json' } });
	});
});
