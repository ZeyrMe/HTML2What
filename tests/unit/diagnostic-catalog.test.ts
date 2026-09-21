import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	DIAGNOSTIC_CATALOG,
	DIAGNOSTIC_CODES,
	MAX_DETAIL_STRING_LENGTH,
	MAX_LOCATION_LENGTH,
	createDiagnosticLocation,
	getDiagnosticDefinition,
	serializeDiagnostic,
	validateDiagnosticDetails
} from '../../src/diagnostics/catalog';

function expectDeeplyFrozen(value: unknown): void {
	expect(Object.isFrozen(value)).toBe(true);
	if (Array.isArray(value)) {
		for (const item of value) expectDeeplyFrozen(item);
		return;
	}
	if (typeof value === 'object' && value !== null) {
		for (const child of Object.values(value)) expectDeeplyFrozen(child);
	}
}

describe('RFC-3301 Story A diagnostic catalog', () => {
	test('contains a unique, namespace-aligned closed code set', () => {
		expect(DIAGNOSTIC_CODES).toHaveLength(27);
		expect(new Set(DIAGNOSTIC_CODES).size).toBe(DIAGNOSTIC_CODES.length);
		expect([...DIAGNOSTIC_CODES]).toEqual([...DIAGNOSTIC_CODES].sort());

		for (const code of DIAGNOSTIC_CODES) {
			const definition = getDiagnosticDefinition(code);
			expect(definition).toBeDefined();
			expect(code.startsWith(`${definition?.namespace}_`)).toBe(true);
			expect(definition?.code).toBe(code);
			expect(['info', 'warning', 'error']).toContain(definition?.severity);
			expect(['parse', 'find', 'recover', 'filter', 'normalize', 'profile', 'security', 'export']).toContain(
				definition?.stage
			);
			expect(typeof definition?.recoverable).toBe('boolean');
			expect(definition?.message).toEqual(expect.any(String));
		}

		expect(getDiagnosticDefinition('PIPELINE_DOES_NOT_EXIST')).toBeUndefined();
	});

	test('deep-freezes catalog definitions, schemas, and code list', () => {
		expectDeeplyFrozen(DIAGNOSTIC_CATALOG);
		expectDeeplyFrozen(DIAGNOSTIC_CODES);
		for (const code of DIAGNOSTIC_CODES) {
			expectDeeplyFrozen(getDiagnosticDefinition(code));
		}
	});

	test('validates required, optional, primitive, and bounded details', () => {
		expect(validateDiagnosticDetails('PIPELINE_REMOVAL_RECORDED', {
			reason: 'noise',
			step: 'filter'
		})).toEqual({ ok: true, value: { step: 'filter', reason: 'noise' } });
		expect(validateDiagnosticDetails('PIPELINE_CONTENT_NOT_FOUND', undefined)).toEqual({
			ok: true,
			value: {}
		});
		expect(validateDiagnosticDetails('PIPELINE_CONTENT_FALLBACK', {})).toMatchObject({
			ok: false,
			error: { reason: 'missing-required-field', field: 'selector' }
		});
		expect(validateDiagnosticDetails('PIPELINE_CONTENT_FALLBACK', { selector: 42 })).toMatchObject({
			ok: false,
			error: { reason: 'wrong-type', field: 'selector' }
		});
		expect(validateDiagnosticDetails('PIPELINE_CONTENT_FALLBACK', { selector: 'ok', extra: true })).toMatchObject({
			ok: false,
			error: { reason: 'undeclared-field', field: 'extra' }
		});
		expect(validateDiagnosticDetails('PROFILE_SCHEMA_UNSUPPORTED', { major: Number.POSITIVE_INFINITY, minor: 1 })).toMatchObject({
			ok: false,
			error: { reason: 'not-finite-number', field: 'major' }
		});
		expect(validateDiagnosticDetails('PROFILE_SCHEMA_UNSUPPORTED', ['1', '0'])).toMatchObject({
			ok: false,
			error: { reason: 'not-an-object' }
		});
		expect(validateDiagnosticDetails('NO_SUCH_CODE', {})).toMatchObject({
			ok: false,
			error: { reason: 'unknown-code' }
		});

		const tooLong = 'x'.repeat(MAX_DETAIL_STRING_LENGTH + 1);
		expect(validateDiagnosticDetails('PIPELINE_CONTENT_FALLBACK', { selector: tooLong })).toMatchObject({
			ok: false,
			error: { reason: 'string-too-long', field: 'selector' }
		});
	});

	test('removes every control character from locations and details', () => {
		expect(createDiagnosticLocation('dom-path', 'a\u0000b\u0001c\u007fd')).toEqual({
			kind: 'dom-path',
			value: 'abcd'
		});
		const location = createDiagnosticLocation('source-ref', 'x'.repeat(MAX_LOCATION_LENGTH + 20));
		expect(location.value).toHaveLength(MAX_LOCATION_LENGTH);
		const result = validateDiagnosticDetails('PIPELINE_CONTENT_FALLBACK', {
			selector: 'a\u0000b\u0001c\u007fd'
		});
		expect(result).toEqual({ ok: true, value: { selector: 'abcd' } });
	});

	test('serializes metadata and details in stable schema order', () => {
		const location = createDiagnosticLocation('profile-path', '/content/0');
		const serialized = serializeDiagnostic({
			code: 'PIPELINE_REMOVAL_RECORDED',
			location,
			details: { reason: 'noise', step: 'filter', selector: 'aside' }
		});
		expect(serialized).toBe(
			'{"code":"PIPELINE_REMOVAL_RECORDED","severity":"info","recoverable":true,"stage":"filter","location":{"kind":"profile-path","value":"/content/0"},"details":{"step":"filter","selector":"aside","reason":"noise"}}'
		);
	});

	test('stays DOM-free and import-free as a pure data module', () => {
		const source = readFileSync(new URL('../../src/diagnostics/catalog.ts', import.meta.url), 'utf8');
		expect(source).not.toMatch(/^\s*import\s/m);
		expect(source).not.toMatch(/\bglobalThis\b/);
	});
});
