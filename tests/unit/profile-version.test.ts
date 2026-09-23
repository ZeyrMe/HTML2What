import { describe, expect, test } from 'vitest';
import {
	checkProfileSchemaVersion,
	PROFILE_SCHEMA_VERSION,
	serializeProfileValidationIssue,
	validateDocumentProfile,
	type ProfileValidationIssue
} from '../../src/profile/validation/validator';
import { checkProfileCompatibility, CURRENT_COMPATIBILITY_MANIFEST } from '../../src/compatibility';

function validProfile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims: [] },
		content: { kind: 'document', id: 'n1', children: [] },
		resources: [],
		diagnostics: [],
		provenance: [],
		...overrides
	};
}

describe('RFC-3103 Story C profile schema version', () => {
	test('exposes a frozen data-contract version independent of package version', () => {
		expect(PROFILE_SCHEMA_VERSION).toEqual({ major: 1, minor: 0 });
		expect(Object.isFrozen(PROFILE_SCHEMA_VERSION)).toBe(true);
		expect(validateDocumentProfile(validProfile())).toEqual([]);
	});

	test('accepts the supported version and compatible older minors', () => {
		expect(checkProfileSchemaVersion({ major: 1, minor: 0 })).toEqual({ compatible: true });
		expect(checkProfileSchemaVersion({ major: 1, minor: 1 }, [{ major: 1, minor: 2 }])).toEqual({ compatible: true });
	});

	test('rejects malformed, unknown-major, and future-minor versions with stable issues', () => {
		const malformed = checkProfileSchemaVersion({ major: 1, minor: -1 });
		expect(malformed.compatible).toBe(false);
		expect(malformed.issue).toMatchObject({ code: 'invalid-schema-version', path: '/schemaVersion' });

		const extra = checkProfileSchemaVersion({ major: 1, minor: 0, extra: true });
		expect(extra.issue).toMatchObject({ code: 'unexpected-property', path: '/schemaVersion/extra' });

		const major = checkProfileSchemaVersion({ major: 2, minor: 0 });
		expect(major.issue).toMatchObject({ code: 'unsupported-schema-major', path: '/schemaVersion' });

		const minor = checkProfileSchemaVersion({ major: 1, minor: 1 });
		expect(minor.issue).toMatchObject({ code: 'unsupported-schema-minor', path: '/schemaVersion' });
	});

	test('fails document validation at the schema boundary before content repair', () => {
		const majorIssues = validateDocumentProfile(validProfile({ schemaVersion: { major: 99, minor: 0 } }));
		expect(majorIssues.map((entry) => `${entry.code}:${entry.path}`)).toContain(
			'unsupported-schema-major:/schemaVersion'
		);
		const invalidIssues = validateDocumentProfile(validProfile({ schemaVersion: null }));
		expect(invalidIssues[0]).toMatchObject({ code: 'invalid-schema-version', path: '/schemaVersion' });
	});

	test('runs the RFC-5303 compatibility gate on profile-shaped input', () => {
		const result = checkProfileCompatibility(
			{ schemaVersion: { major: 2, minor: 0 } },
			CURRENT_COMPATIBILITY_MANIFEST,
		);
		expect(result.status).toBe('incompatible');
		if (result.status !== 'incompatible') return;
		expect(result.error.code).toBe('profile-major-unsupported');
	});

	test('serializes issues with stable key order and byte-identical output', () => {
		const entry: ProfileValidationIssue = {
			code: 'unsupported-schema-minor',
			path: '/schemaVersion',
			message: 'future minor'
		};
		const serialized = serializeProfileValidationIssue(entry);
		expect(serialized).toBe('{"code":"unsupported-schema-minor","path":"/schemaVersion","message":"future minor"}');
		expect(serialized).toBe(serializeProfileValidationIssue(entry));
	});
});
