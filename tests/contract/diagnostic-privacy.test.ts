import { describe, expect, test } from 'vitest';
import {
	createPrivacyBudget,
	DEFAULT_PRIVACY_BUDGET,
	isSensitiveKeyName,
	PRIVACY_BUDGET_LIMITS,
	PRIVACY_REDACTED,
	redactSensitiveText,
	sanitizeForPrivacy,
	serializePrivacyResult,
	serializePrivacyTruncation
} from '../../src/diagnostics/privacy';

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

describe('RFC-3303 Story C diagnostic privacy contract', () => {
	test('clamps untrusted budgets to bounded frozen defaults', () => {
		const budget = createPrivacyBudget({
			maxTextLength: Number.POSITIVE_INFINITY,
			maxEntries: -10,
			maxDepth: 2.9,
			maxObjectKeys: 999
		});
		expect(budget).toEqual({
			maxTextLength: DEFAULT_PRIVACY_BUDGET.maxTextLength,
			maxEntries: PRIVACY_BUDGET_LIMITS.minEntries,
			maxDepth: 2,
			maxObjectKeys: PRIVACY_BUDGET_LIMITS.maxObjectKeys
		});
		expectDeeplyFrozen(budget);
		expect(createPrivacyBudget(null)).toEqual(DEFAULT_PRIVACY_BUDGET);
		expect(createPrivacyBudget(undefined)).toEqual(DEFAULT_PRIVACY_BUDGET);
	});

	test('redacts URL credentials, sensitive query values, cookie pairs, and sensitive keys', () => {
		const source = 'https://alice:password@example.test/path?token=token-value&api_key=api-value&ok=kept;session_id=session-value';
		const redacted = redactSensitiveText(source);
		expect(redacted).toContain('https://[redacted]@example.test');
		expect(redacted).toContain(`token=${PRIVACY_REDACTED}`);
		expect(redacted).toContain(`api_key=${PRIVACY_REDACTED}`);
		expect(redacted).toContain(`session_id=${PRIVACY_REDACTED}`);
		expect(redacted).toContain('ok=kept');
		expect(redacted).not.toContain('password');
		expect(redacted).not.toContain('token-value');
		expect(redacted).not.toContain('api-value');
		expect(redacted).not.toContain('session-value');

		for (const key of ['token', 'Access-Token', 'api_key', 'authorization', 'client_secret', 'session-id']) {
			expect(isSensitiveKeyName(key)).toBe(true);
		}
		expect(isSensitiveKeyName('title')).toBe(false);
	});

	test('sanitizes nested diagnostic payloads without mutating input', () => {
		const input = {
			z: 'https://user:pass@example.test/?cookie=secret-cookie',
			token: 'top-secret-token',
			nested: { authorization: 'Bearer secret-header', title: 'safe' },
			list: ['safe', 'https://u:p@example.test/?password=secret-password']
		};
		const snapshot = JSON.parse(JSON.stringify(input)) as typeof input;
		const result = sanitizeForPrivacy(input);
		expect(input).toEqual(snapshot);
		expect(result.wasModified).toBe(true);
		expect(JSON.stringify(result.value)).not.toContain('top-secret-token');
		expect(JSON.stringify(result.value)).not.toContain('secret-header');
		expect(JSON.stringify(result.value)).not.toContain('secret-password');
		expect(result.truncations.length).toBeGreaterThan(0);
		expect(result.truncations.some(notice => notice.reason === 'sensitive-key-redacted')).toBe(true);
		expect(result.truncations.some(notice => notice.reason === 'url-credentials-redacted')).toBe(true);
		expectDeeplyFrozen(result);
	});

	test('keeps every surviving string within the text budget and reports truncation', () => {
		const budget = { maxTextLength: PRIVACY_BUDGET_LIMITS.minTextLength };
		const result = sanitizeForPrivacy({ body: 'x'.repeat(100) }, budget);
		const body = (result.value as { body: string }).body;
		expect(body.length).toBeLessThanOrEqual(PRIVACY_BUDGET_LIMITS.minTextLength);
		expect(result.truncations).toContainEqual(expect.objectContaining({
			reason: 'text-truncated',
			limit: PRIVACY_BUDGET_LIMITS.minTextLength,
			actual: 100
		}));
	});

	test('reports array, object-key, and depth budgets instead of silently dropping data', () => {
		const result = sanitizeForPrivacy(
			{
				array: [1, 2, 3],
				object: { a: 1, b: 2, c: 3, d: 4, e: 5 },
				deep: { one: { two: { three: 'too deep' } } }
			},
			{ maxEntries: 2, maxObjectKeys: 2, maxDepth: 1 }
		);
		expect((result.value as { array: unknown[] }).array).toHaveLength(2);
		expect(result.truncations).toEqual(expect.arrayContaining([
			expect.objectContaining({ reason: 'entries-truncated', limit: 2, actual: 3 }),
			expect.objectContaining({ reason: 'key-dropped', limit: PRIVACY_BUDGET_LIMITS.minObjectKeys, actual: 5 }),
			expect.objectContaining({ reason: 'depth-exceeded', limit: 1 })
		]));
	});

	test('drops non-plain and non-finite values with explainable notices', () => {
		const result = sanitizeForPrivacy({ nan: Number.NaN, infinity: Number.POSITIVE_INFINITY, fn: () => 'secret', date: new Date(0) });
		expect(result.value).toEqual({ date: null, fn: null, infinity: null, nan: null });
		expect(result.truncations.filter(notice => notice.reason === 'value-dropped')).toHaveLength(4);
	});

	test('never throws for hostile getters or proxy-shaped input', () => {
		const hostileBudget = Object.defineProperty({}, 'maxDepth', {
			get: () => {
				throw new Error('budget getter failure');
			}
		});
		expect(() => createPrivacyBudget(hostileBudget)).not.toThrow();

		const hostileInput = new Proxy({}, {
			getPrototypeOf: () => {
				throw new Error('prototype failure');
			}
		});
		const result = sanitizeForPrivacy(hostileInput);
		expect(result.value).toBeNull();
		expect(result.truncations).toContainEqual(expect.objectContaining({
			path: '$',
			reason: 'value-dropped'
		}));
	});

	test('serializes equivalent payloads deterministically and exposes notices as structured data', () => {
		const first = sanitizeForPrivacy({ b: 'two', a: 'one' }, { maxTextLength: 16 });
		const second = sanitizeForPrivacy({ a: 'one', b: 'two' }, { maxTextLength: 16 });
		expect(serializePrivacyResult(first)).toBe(serializePrivacyResult(second));
		const notice = first.truncations[0];
		if (notice !== undefined) {
			expect(serializePrivacyTruncation(notice)).toBe(JSON.stringify(notice));
		}
		expect(JSON.parse(serializePrivacyResult(first)).truncations).toEqual(
			first.truncations.map(serializePrivacyTruncation)
		);
	});
});
