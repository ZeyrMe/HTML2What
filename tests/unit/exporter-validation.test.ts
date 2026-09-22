import { describe, expect, test } from 'vitest';
import {
	validateExporterOptions,
	validateExporterProfile,
	validateExporterRequest
} from '../../src/profile/validation/exporter';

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

function issuePaths(result: { status: string; issues?: readonly { code: string; path: string }[] }): readonly string[] {
	return result.issues?.map(issue => `${issue.code}:${issue.path}`) ?? [];
}

describe('RFC-5101 Story B exporter validation', () => {
	test('mints an opaque frozen profile only after the DOM-free validator succeeds', () => {
		const input = validProfile();
		const result = validateExporterProfile(input);

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile).not.toBe(input);
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.profile)).toBe(true);
		expect(Object.isFrozen(result.profile.metadata)).toBe(true);
		expect(Object.isFrozen(result.profile.content)).toBe(true);
		expect(Object.isFrozen(result.profile.provenance)).toBe(true);
		expect(input).toEqual(validProfile());
		expect(Object.isFrozen(input)).toBe(false);
		expect(Object.isFrozen(input.metadata)).toBe(false);
		expect(Object.isFrozen(input.content)).toBe(false);
	});

	test('does not alias a frozen parent with mutable descendants', () => {
		const input = validProfile();
		Object.freeze(input);
		const result = validateExporterProfile(input);

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(Object.isFrozen(input.content)).toBe(false);
		expect(Object.isFrozen(result.profile.content)).toBe(true);
		expect(result.profile.content).not.toBe(input.content);
	});

	test('rejects malformed and unsupported profiles before branding', () => {
		const malformed = validateExporterProfile(validProfile({ schemaVersion: { major: 99, minor: 0 } }));
		expect(malformed.status).toBe('failure');
		expect(issuePaths(malformed)).toContain('unsupported-schema-major:/schemaVersion');
		expect('profile' in malformed).toBe(false);

		const unknown = validateExporterProfile(validProfile({ future: true }));
		expect(unknown.status).toBe('failure');
		expect(issuePaths(unknown)).toContain('unexpected-property:/future');
		expect(Object.isFrozen(unknown)).toBe(true);

		const missingVersion = validProfile();
		delete missingVersion.schemaVersion;
		expect(issuePaths(validateExporterProfile(missingVersion))).toContain('missing-field:/schemaVersion');
	});

	test('rejects standalone undefined options but defaults omitted request options', () => {
		expect(issuePaths(validateExporterOptions(undefined))).toEqual(['options-not-an-object:$']);
		const result = validateExporterRequest({ profile: validProfile() });

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.options).toEqual({
			common: { includeFrontmatter: false, failurePolicy: 'lossy' },
			formats: {
				markdown: { flavor: 'legacy-markdown' },
				plain: { includeLinkUrls: false },
				html: { mode: 'fragment', includeMetadata: false }
			}
		});
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.options)).toBe(true);
		expect(Object.isFrozen(result.options.common)).toBe(true);
		expect(Object.isFrozen(result.options.formats)).toBe(true);
		expect(Object.isFrozen(result.options.formats?.markdown)).toBe(true);
	});

	test('rejects unknown option keys and invalid closed-set values without normalization', () => {
		const result = validateExporterOptions({
			unknown: true,
			common: { baseUrl: 42, includeFrontmatter: 'yes', failurePolicy: 'repair', extra: true },
			formats: { rtf: {}, markdown: { flavor: 'turndown', extra: true } }
		});

		expect(result.status).toBe('failure');
		expect(issuePaths(result)).toEqual([
			'options-unexpected-property:/unknown',
			'options-unexpected-property:/common/extra',
			'options-base-url-invalid:/common/baseUrl',
			'options-include-frontmatter-not-boolean:/common/includeFrontmatter',
			'options-failure-policy-unknown:/common/failurePolicy',
			'options-unexpected-property:/formats/rtf',
			'options-unexpected-property:/formats/markdown/extra',
			'options-markdown-flavor-unknown:/formats/markdown/flavor'
		]);
		expect('options' in result).toBe(false);
	});

	test('rejects explicitly present undefined option fields', () => {
		for (const input of [
			{ common: undefined },
			{ formats: { markdown: undefined } },
			{ common: { includeFrontmatter: undefined } },
			{ formats: { markdown: { flavor: undefined } } }
		]) {
			expect(validateExporterOptions(input).status).toBe('failure');
		}
	});

	test('validates a combined request and re-roots profile and option paths', () => {
		const result = validateExporterRequest({
			profile: validProfile({ schemaVersion: { major: 2, minor: 0 } }),
			options: { common: { failurePolicy: 'repair' } },
			unexpected: true
		});

		expect(result.status).toBe('failure');
		expect(issuePaths(result)).toEqual([
			'request-unexpected-property:/unexpected',
			'unsupported-schema-major:/profile/schemaVersion',
			'options-failure-policy-unknown:/options/common/failurePolicy'
		]);
	});

	test('returns a canonical request without aliasing untrusted input', () => {
		const profile = validProfile();
		const options = { common: { includeFrontmatter: true } };
		const result = validateExporterRequest({ profile, options });

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.options.common?.includeFrontmatter).toBe(true);
		expect(result.profile).not.toBe(profile);
		options.common.includeFrontmatter = false;
		expect(result.options.common?.includeFrontmatter).toBe(true);
	});
});
