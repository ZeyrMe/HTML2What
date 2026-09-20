import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	FAMILY_FIXTURE_FAMILIES,
	FAMILY_FIXTURE_MANIFEST,
	FAMILY_PROFILE_KINDS,
	readFamilyFixtureManifest,
	sortFamilyFixtureEntries,
	validateFamilyFixtureManifest,
	type FamilyFixtureEntry,
} from '../../tests/harness/family-fixture-manifest';
import { PROFILE_NODE_KINDS } from '../../src/profile/nodes';

const root = resolve(__dirname, '../..');
const checker = resolve(root, 'scripts/check-family-fixture-manifest.mjs');

const behaviorKinds: Record<string, (typeof PROFILE_NODE_KINDS)[number]> = {
	'behavior.mathBlock.default': 'mathBlock',
	'behavior.mathInline.default': 'mathInline',
	'behavior.codeBlock.default': 'codeBlock',
	'behavior.codeInline.default': 'codeInline',
	'behavior.image.default': 'image',
	'behavior.figure.default': 'figure',
	'behavior.footnoteRef.default': 'footnoteRef',
	'behavior.callout.default': 'callout',
};

const validationContext = {
	knownBehaviorIds: Object.keys(behaviorKinds),
	behaviorKinds,
	knownNodeKinds: PROFILE_NODE_KINDS,
	fixtureExists: (fixturePath: string) => existsSync(resolve(root, fixturePath)),
};

function cloneManifest(): Array<{
	fixturePath: string;
	family: string;
	behaviorId: string;
	profileAssertions: Array<{ nodeKind: string; minCount: number }>;
	allowedDifferences: Array<{ category: string; reason: string }>;
}> {
	return FAMILY_FIXTURE_MANIFEST.map(entry => ({
		fixturePath: entry.fixturePath,
		family: entry.family,
		behaviorId: entry.behaviorId,
		profileAssertions: entry.profileAssertions.map(assertion => ({ ...assertion })),
		allowedDifferences: entry.allowedDifferences.map(difference => ({ ...difference })),
	}));
}

describe('RFC-4401 Story A family fixture manifest', () => {
	test('covers every migration family with existing fixtures and valid contracts', () => {
		const result = validateFamilyFixtureManifest(FAMILY_FIXTURE_MANIFEST, validationContext);
		expect(result).toEqual({ ok: true });
		expect(FAMILY_FIXTURE_MANIFEST).toHaveLength(19);

		const counts = Object.fromEntries(
			FAMILY_FIXTURE_FAMILIES.map(family => [
				family,
				FAMILY_FIXTURE_MANIFEST.filter(entry => entry.family === family).length,
			])
		);
		expect(counts).toEqual({ math: 4, code: 4, media: 4, footnote: 4, callout: 3 });
		expect(FAMILY_FIXTURE_MANIFEST.every(entry => existsSync(resolve(root, entry.fixturePath)))).toBe(true);
	});

	test('is deeply frozen and sorted without mutating the reviewed manifest', () => {
		expect(Object.isFrozen(FAMILY_FIXTURE_MANIFEST)).toBe(true);
		expect(FAMILY_FIXTURE_MANIFEST.every(entry => Object.isFrozen(entry))).toBe(true);
		expect(FAMILY_FIXTURE_MANIFEST.every(entry => Object.isFrozen(entry.profileAssertions))).toBe(true);
		expect(FAMILY_FIXTURE_MANIFEST.every(entry => Object.isFrozen(entry.allowedDifferences))).toBe(true);

		const sorted = readFamilyFixtureManifest();
		expect(sorted).not.toBe(FAMILY_FIXTURE_MANIFEST);
		expect(sorted.map(entry => entry.fixturePath)).toEqual(
			[...sorted].map(entry => entry.fixturePath).sort()
		);
		expect(sortFamilyFixtureEntries(FAMILY_FIXTURE_MANIFEST)).toEqual(sorted);
	});

	test('checks the manifest through the filesystem checker without writing expected output', () => {
		const result = spawnSync(process.execPath, ['--no-warnings', checker], { cwd: root, encoding: 'utf8' });
		expect(result.status).toBe(0);
		expect(result.stdout).toContain('19 entries across all Story A families');
		expect(result.stderr).toBe('');
	});

	test.each([
		['duplicate fixture ownership', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[1]!.fixturePath = manifest[0]!.fixturePath;
		}],
		['unknown behavior', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.behaviorId = 'behavior.notRegistered.default';
		}],
		['family and behavior mismatch', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.family = 'media';
		}],
		['absolute fixture path', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.fixturePath = '/tmp/outside.html';
		}],
		['empty Profile assertion', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.profileAssertions = [];
		}],
		['invalid allowed difference reason', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.allowedDifferences = [{ category: 'serialization', reason: '' }];
		}],
		['missing fixture', (manifest: ReturnType<typeof cloneManifest>) => {
			manifest[0]!.fixturePath = 'tests/fixtures/does-not-exist.html';
		}],
	] as const)('$0 fails closed', (_name, mutate) => {
		const manifest = cloneManifest();
		mutate(manifest);
		const result = validateFamilyFixtureManifest(manifest, validationContext);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.length).toBeGreaterThan(0);
	});

	test('rejects a non-array boundary value and preserves family kind constraints', () => {
		const invalidManifest = (() => {
			const value: unknown = 'not-an-array';
			return value as never;
		})();
		const result = validateFamilyFixtureManifest(invalidManifest, validationContext);
		expect(result).toMatchObject({ ok: false, issues: [{ code: 'manifest-not-array' }] });
		for (const [family, kinds] of Object.entries(FAMILY_PROFILE_KINDS)) {
			expect(kinds.length, family).toBeGreaterThan(0);
		}
	});
});
