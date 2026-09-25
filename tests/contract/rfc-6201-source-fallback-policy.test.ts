/**
 * RFC-6201 Story B: SourceFallbackPolicy contract (DOM-free).
 *
 * The retained source-level fallback semantics — async-first preferred
 * extractor and the zero-word generic async fallback — must be expressed as
 * a frozen, DOM-free policy with pure evaluators
 * (src/sources/fallback-policy.ts), never as inline gates reading the legacy
 * `useAsync` switch off the session options. This contract freezes the
 * trigger/acceptance matrix, the legacy-switch redefinition, and the
 * fail-closed source expectations for both consumers.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	resolveSourceFallbackPolicy,
	shouldAttemptZeroWordAsyncFallback,
	shouldRunPreferredAsyncSource,
	type SourceFallbackPolicy
} from '../../src/sources/fallback-policy';

const policyPath = fileURLToPath(new URL('../../src/sources/fallback-policy.ts', import.meta.url));
const helperPath = fileURLToPath(
	new URL('../../src/application/canonical-async-extraction.ts', import.meta.url),
);
const useCaseSource = readFileSync(
	fileURLToPath(new URL('../../src/application/extract.ts', import.meta.url)),
	'utf8',
);

describe('RFC-6201 SourceFallbackPolicy: legacy switch redefinition', () => {
	test('unset (undefined) keeps async sources enabled', () => {
		const policy = resolveSourceFallbackPolicy({});
		expect(policy.asyncSourceMode).toBe('enabled');
	});

	test('explicit true keeps async sources enabled', () => {
		expect(resolveSourceFallbackPolicy({ useAsync: true }).asyncSourceMode).toBe('enabled');
	});

	test('only an explicit false disables async sources', () => {
		expect(resolveSourceFallbackPolicy({ useAsync: false }).asyncSourceMode).toBe('disabled');
	});

	test('resolved policy is frozen with the historical zero-word threshold', () => {
		const policy = resolveSourceFallbackPolicy({});
		expect(Object.isFrozen(policy)).toBe(true);
		expect(policy.syncZeroWordMax).toBe(0);
	});
});

describe('RFC-6201 SourceFallbackPolicy: trigger matrix', () => {
	const enabled = resolveSourceFallbackPolicy({});
	const disabled = resolveSourceFallbackPolicy({ useAsync: false });

	test('preferred async source runs exactly when the policy is enabled', () => {
		expect(shouldRunPreferredAsyncSource(enabled)).toBe(true);
		expect(shouldRunPreferredAsyncSource(disabled)).toBe(false);
	});

	test('zero-word fallback fires at the threshold only when enabled', () => {
		expect(shouldAttemptZeroWordAsyncFallback(enabled, { wordCount: 0 })).toBe(true);
		expect(shouldAttemptZeroWordAsyncFallback(enabled, { wordCount: 1 })).toBe(false);
		expect(shouldAttemptZeroWordAsyncFallback(enabled, { wordCount: -1 })).toBe(false);
		expect(shouldAttemptZeroWordAsyncFallback(disabled, { wordCount: 0 })).toBe(false);
	});

	test('evaluators are stable for the frozen default policy instance', () => {
		const again: SourceFallbackPolicy = resolveSourceFallbackPolicy({ useAsync: true });
		expect(shouldRunPreferredAsyncSource(again)).toBe(
			shouldRunPreferredAsyncSource(enabled),
		);
		expect(shouldAttemptZeroWordAsyncFallback(again, { wordCount: 0 })).toBe(true);
	});
});

describe('RFC-6201 SourceFallbackPolicy: fail-closed source (no inline gates)', () => {
	test('the policy module is DOM-free', () => {
		const source = readFileSync(policyPath, 'utf8');
		expect(source).not.toMatch(/\bDocument\b|\bElement\b|querySelector|import .*dom/i);
	});

	test('the async extraction helper consumes the policy evaluators, not inline gates', () => {
		const helperSource = readFileSync(helperPath, 'utf8');
		expect(helperSource).toContain('shouldRunPreferredAsyncSource');
		expect(helperSource).toContain('shouldAttemptZeroWordAsyncFallback');
		expect(helperSource).toContain('getSourceFallbackPolicy');
		expect(helperSource).not.toContain('useAsync');
		expect(helperSource).not.toContain('wordCount === 0');
	});

	test('the application use case resolves the policy once instead of reading useAsync gates', () => {
		expect(useCaseSource).toContain('resolveSourceFallbackPolicy');
		expect(useCaseSource).not.toContain('session.options.useAsync !== false');
	});
});
