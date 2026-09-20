import { describe, expect, test } from 'vitest';
import {
	createRecoveryOutcome,
	isRecoveryOutcome,
	isRecoveryStatus,
	serializeRecoveryOutcome
} from '../../src/diagnostics/quality';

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

function validFailure(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		kind: 'recovery-outcome',
		status: 'failed',
		diagnostic: {
			code: 'PIPELINE_REMOVAL_RECORDED',
			details: { step: 'recover', selector: '.article' }
		},
		...overrides
	};
}

describe('RFC-3303 Story A recovery status semantics', () => {
	test('accepts the closed statuses and orthogonal absence reasons', () => {
		for (const status of ['exact', 'reconstructed', 'failed'] as const) {
			const input = status === 'failed'
				? validFailure()
				: { kind: 'recovery-outcome', status };
			const result = createRecoveryOutcome(input);
			expect(result.ok).toBe(true);
			if (result.ok) expect(result.value.status).toBe(status);
		}

		for (const reason of ['not-attempted', 'not-applicable'] as const) {
			const result = createRecoveryOutcome({
				kind: 'recovery-outcome',
				status: 'absence',
				reason
			});
			expect(result).toEqual({
				ok: true,
				value: { kind: 'recovery-outcome', status: 'absence', reason }
			});
		}
	});

	test('rejects malformed discriminators and missing status', () => {
		for (const input of [
			{ status: 'exact' },
			{ kind: 'wrong', status: 'exact' },
			{ kind: 'recovery-outcome', status: 'future' },
			{ kind: 'recovery-outcome' },
			{ kind: 'recovery-outcome', status: 1 }
		]) {
			const result = createRecoveryOutcome(input);
			expect(result.ok).toBe(false);
		}
	});

	test('enforces status-specific fields and forbids fuzzy confidence', () => {
		const malformed = [
			{ kind: 'recovery-outcome', status: 'failed' },
			{ kind: 'recovery-outcome', status: 'failed', reason: 'not-attempted', diagnostic: validFailure().diagnostic },
			{ kind: 'recovery-outcome', status: 'absence' },
			{ kind: 'recovery-outcome', status: 'absence', reason: 'not-attempted', diagnostic: validFailure().diagnostic },
			{ kind: 'recovery-outcome', status: 'exact', reason: 'not-attempted' },
			{ kind: 'recovery-outcome', status: 'reconstructed', diagnostic: validFailure().diagnostic },
			{ kind: 'recovery-outcome', status: 'exact', confidence: 0.9 },
			{ kind: 'recovery-outcome', status: 'exact', confidence: 'high' }
		];
		for (const input of malformed) {
			const result = createRecoveryOutcome(input);
			expect(result.ok).toBe(false);
		}
	});

	test('requires a registered, closed-schema diagnostic for failed outcomes', () => {
		const malformed = [
			validFailure({ diagnostic: { code: 'NO_SUCH_CODE', details: {} } }),
			validFailure({ diagnostic: { code: 'PIPELINE_CONTENT_FALLBACK', details: {} } }),
			validFailure({ diagnostic: { code: 'PIPELINE_CONTENT_FALLBACK', details: { selector: '.x', extra: true } } }),
			validFailure({ diagnostic: { code: 'PIPELINE_CONTENT_FALLBACK', details: { selector: '.x' }, extra: true } })
		];
		for (const input of malformed) {
			const result = createRecoveryOutcome(input);
			expect(result.ok).toBe(false);
		}

		const result = createRecoveryOutcome(validFailure());
		expect(result.ok).toBe(true);
	});

	test('redacts credentials, sensitive query values, and control characters', () => {
		const result = createRecoveryOutcome(validFailure({
			diagnostic: {
				code: 'PIPELINE_REMOVAL_RECORDED',
				details: {
					step: 'recover',
					selector: 'https://user:secret@example.test/a?token=abc&ok=yes\u0000'
				}
			}
		}));
		expect(result.ok).toBe(true);
		if (result.ok && result.value.status === 'failed') {
			const details = result.value.diagnostic.details;
			expect(details.selector).toBe('https://[redacted]@example.test/a?token=[redacted]&ok=yes');
			expect(JSON.stringify(result.value)).not.toContain('secret');
			expect(JSON.stringify(result.value)).not.toContain('abc');
		}
	});

	test('deep-freezes canonical values and exposes stable predicates/serialization', () => {
		const result = createRecoveryOutcome(validFailure());
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expectDeeplyFrozen(result.value);
		expect(isRecoveryStatus('exact')).toBe(true);
		expect(isRecoveryStatus('absence')).toBe(false);
		expect(isRecoveryOutcome(result.value)).toBe(true);
		expect(isRecoveryOutcome({ kind: 'recovery-outcome', status: 'exact' })).toBe(false);
		expect(serializeRecoveryOutcome(result.value)).toBe(
		'{"kind":"recovery-outcome","status":"failed","diagnostic":{"code":"PIPELINE_REMOVAL_RECORDED","details":{"step":"recover","selector":".article"}}}'
	);

		const absence = createRecoveryOutcome({
			kind: 'recovery-outcome',
			status: 'absence',
			reason: 'not-applicable'
		});
		expect(absence.ok).toBe(true);
		if (absence.ok) {
			expect(serializeRecoveryOutcome(absence.value)).toBe(
				'{"kind":"recovery-outcome","status":"absence","reason":"not-applicable"}'
			);
		}
	});

	test('does not accept non-canonical values through the runtime predicate', () => {
		const candidates: unknown[] = [
			{ kind: 'wrong', status: 'exact' },
			{ kind: 'recovery-outcome', status: 'exact', reason: 'not-attempted' },
			validFailure({ diagnostic: { code: 'PIPELINE_CONTENT_NOT_FOUND', details: {}, extra: false } })
		];
		for (const candidate of candidates) expect(isRecoveryOutcome(candidate)).toBe(false);
	});
});
