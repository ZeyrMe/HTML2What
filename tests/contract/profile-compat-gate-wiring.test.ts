/**
 * RFC-5303 Story C — compatibility gate wiring into the Profile validator's
 * production validation path (`validateExporterProfile`).
 *
 * The gate runs fail-closed against the current compatibility manifest before
 * the brand is minted, while preserving the existing RFC-3103 error contract:
 * every input that the boundary rejected before is rejected with the same
 * stable code and path; new rejection coverage (older-than-minimum minors)
 * maps onto existing codes.
 */
import { describe, expect, test } from 'vitest';
import { validateExporterProfile } from '../../src/profile/validation/exporter';
import {
	CURRENT_COMPATIBILITY_MANIFEST,
	checkProfileCompatibility,
} from '../../src/compatibility';

function validProfile(): Record<string, unknown> {
	return {
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims: [] },
		content: { kind: 'document', id: 'n1', children: [] },
		resources: [],
		diagnostics: [],
		provenance: []
	};
}

function schemaIssues(profile: unknown): readonly { code: string; path: string }[] {
	const result = validateExporterProfile(profile);
	if (result.status !== 'failure') throw new Error('expected failure');
	return result.issues.filter((entry) => entry.path === '/schemaVersion');
}

describe('RFC-5303 gate wiring in validateExporterProfile', () => {
	test('accepts a profile inside the manifest schema range', () => {
		const result = validateExporterProfile(validProfile());
		expect(result.status).toBe('success');
	});

	test('keeps the existing code for an unsupported future major', () => {
		const issues = schemaIssues({ ...validProfile(), schemaVersion: { major: 2, minor: 0 } });
		expect(issues.length).toBeGreaterThan(0);
		expect(issues[0]?.code).toBe('unsupported-schema-major');
	});

	test('keeps the existing code for a future minor', () => {
		const issues = schemaIssues({ ...validProfile(), schemaVersion: { major: 1, minor: 99 } });
		expect(issues.length).toBeGreaterThan(0);
		expect(issues[0]?.code).toBe('unsupported-schema-minor');
	});

	test('keeps the existing code for a malformed schemaVersion', () => {
		const issues = schemaIssues({ ...validProfile(), schemaVersion: { major: 'x' } });
		expect(issues.length).toBeGreaterThan(0);
		expect(issues[0]?.code).toBe('invalid-schema-version');
	});

	test('gate classifies older-than-minimum minors as incompatible (range coverage)', () => {
		// The shipped manifest window (1.0, minCompatibleMinor 0) cannot
		// produce an older valid minor, so the branch is exercised through the
		// pure gate with a manifest whose window starts above the profile's
		// minor; the wired mapping surfaces it as `unsupported-schema-minor`.
		const manifest = {
			...CURRENT_COMPATIBILITY_MANIFEST,
			profileSchema: { major: 1, minor: 5, minCompatibleMinor: 3 },
		};
		const gate = checkProfileCompatibility(validProfile(), manifest);
		expect(gate.status).toBe('incompatible');
		if (gate.status === 'incompatible') {
			expect(gate.error.code).toBe('profile-minor-unsupported');
		}
	});

	test('never throws for hostile schemaVersion shapes', () => {
		for (const hostile of [null, 42, [], { schemaVersion: null }]) {
			const result = validateExporterProfile(hostile);
			expect(result.status).toBe('failure');
		}
	});
});
