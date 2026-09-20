import { describe, expect, test } from 'vitest';
import {
	validateHandlerParams,
	validateHandlerParamsSchema,
	validateHandlerResult,
} from '../../src/handlers/validation';

const schema = {
	mode: { type: 'string' as const, required: true },
	limit: { type: 'number' as const },
	enabled: { type: 'boolean' as const },
};

const element = Object.freeze({
	nodeKind: 'element' as const,
	tagName: 'article',
	attributes: Object.freeze({}),
	childNodes: Object.freeze([]),
	parent: null,
	textContent: 'content',
});

const diagnostic = {
	code: 'PIPELINE_CONTENT_FALLBACK',
	details: { selector: 'article' },
	location: { kind: 'dom-path', value: 'article' },
};

const provenance = {
	source: 'rule',
	stage: 'normalize',
	status: 'exact',
	handlerId: 'fixture.normalize',
	evidence: [{ kind: 'handler-output', summary: 'article normalized' }],
};

describe('RFC-4201 Story B handler runtime validation', () => {
	test('validates pure parameter schemas and values', () => {
		const schemaResult = validateHandlerParamsSchema(schema);
		expect(schemaResult.ok).toBe(true);
		if (!schemaResult.ok) return;
		expect(Object.isFrozen(schemaResult.value)).toBe(true);
		expect(Object.isFrozen(schemaResult.value.mode)).toBe(true);

		const values = validateHandlerParams(schema, { mode: 'compact', limit: 3, enabled: false });
		expect(values.ok).toBe(true);
		if (!values.ok) return;
		expect(values.value).toEqual({ mode: 'compact', limit: 3, enabled: false });
		expect(Object.isFrozen(values.value)).toBe(true);

		for (const invalid of [
			{ mode: 'compact', extra: true },
			{ limit: 1 },
			{ mode: 1 },
			{ mode: 'compact', limit: Number.NaN },
			{ mode: 'compact', enabled: () => true },
		]) {
			expect(validateHandlerParams(schema, invalid).ok).toBe(false);
		}
		for (const invalidSchema of [
			{ mode: { type: 'date' } },
			{ mode: { type: 'string', extra: true } },
			{ mode: { type: 'string', required: 'yes' } },
			{ mode: () => 'remote implementation' },
		]) {
			expect(validateHandlerParamsSchema(invalidSchema).ok).toBe(false);
		}
	});

	test('accepts a valid result and rebuilds frozen diagnostic/provenance data', () => {
		const result = validateHandlerResult({
			changed: true,
			status: 'applied',
			diagnostics: [diagnostic],
			provenance: [provenance],
			profilePatch: { nodeIds: ['node-1'] },
			protectedElements: [{ element, reason: 'verbatim' }],
		}, { stage: 'normalize' });

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.diagnostics)).toBe(true);
		expect(Object.isFrozen(result.value.diagnostics[0]?.details)).toBe(true);
		expect(Object.isFrozen(result.value.diagnostics[0]?.location)).toBe(true);
		expect(Object.isFrozen(result.value.provenance)).toBe(true);
		expect(result.value.diagnostics[0]?.location).toEqual({ kind: 'dom-path', value: 'article' });
		expect(result.value.profilePatch?.nodeIds).toEqual(['node-1']);
	});

	test('enforces result status and field invariants', () => {
		const invalidResults = [
			{ changed: true, status: 'failed', diagnostics: [], provenance: [] },
			{ changed: true, status: 'unknown', diagnostics: [], provenance: [] },
			{ changed: true, status: 'applied', diagnostics: [], provenance: [], behavior: 'remote' },
			{ changed: true, status: 'applied', diagnostics: [{ code: 'PIPELINE_CONTENT_FALLBACK', details: {} }], provenance: [] },
			{ changed: true, status: 'applied', diagnostics: [{ ...diagnostic, location: { kind: 'window', value: 'x' } }], provenance: [] },
			{ changed: true, status: 'applied', diagnostics: [], provenance: [{ source: 'rule', stage: 'normalize', status: 'unknown' }] },
			{ changed: true, status: 'normalize', diagnostics: [], provenance: [], protectedElements: [{ element, reason: 'custom' }] },
			{ changed: true, status: 'applied', diagnostics: [], provenance: [], protectedElements: [{ element: {}, reason: 'security' }] },
		];
		for (const invalid of invalidResults) {
			expect(validateHandlerResult(invalid).ok).toBe(false);
		}
		const recoverPatch = validateHandlerResult({
			changed: true,
			status: 'applied',
			diagnostics: [],
			provenance: [],
			profilePatch: { nodeIds: ['node-1'] },
		}, { stage: 'recover' });
		expect(recoverPatch.ok).toBe(false);
	});

	test('rejects hostile input without throwing', () => {
		const hostile = new Proxy({}, {
			ownKeys: () => { throw new Error('hostile keys'); },
		});
		expect(() => validateHandlerParamsSchema(hostile)).not.toThrow();
		expect(() => validateHandlerParams(schema, hostile)).not.toThrow();
		expect(() => validateHandlerResult(hostile)).not.toThrow();
		expect(validateHandlerResult(hostile).ok).toBe(false);
	});
});
