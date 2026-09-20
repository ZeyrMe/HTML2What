import { describe, expect, test } from 'vitest';
import {
	createSourceLoadOutcome,
	createSourceMatch,
	createSourceProbe,
	type SourceAdapter,
	type SourceLoadOutcome,
	type SourceMatch,
	type SourceSelectionResult,
} from '../../src/sources/selection/contracts';
import { createSourceDocument, type SourceDocument } from '../../src/sources/contracts';

function sourceDocument(): SourceDocument {
	const result = createSourceDocument({
		document: { URL: 'https://example.test/article' },
		kind: 'api',
		effectiveUrl: 'https://example.test/article',
		urlSource: 'explicit',
		completeness: 'complete',
		missingReasons: [],
		provenance: [],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

describe('RFC-4102 Story A source adapter contracts', () => {
	test('creates a plain-data probe and rejects transport/content impostors', () => {
		const result = createSourceProbe({
			url: 'https://example.test/article',
			capabilities: ['network'],
			domHints: [{ kind: 'selector-hit', value: 'article' }],
		});

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value).toEqual({
			url: 'https://example.test/article',
			capabilities: ['network'],
			domHints: [{ kind: 'selector-hit', value: 'article' }],
		});
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.capabilities)).toBe(true);
		expect(Object.isFrozen(result.value.domHints)).toBe(true);

		for (const input of [
			{ url: 'https://example.test', capabilities: [], fetch: () => undefined },
			{ url: 'not a URL', capabilities: [] },
			{ url: 'https://', capabilities: [] },
			{ url: 'https://example.test', capabilities: [], extra: true },
		]) {
			const rejected = createSourceProbe(input);
			expect(rejected.ok).toBe(false);
		}

		const hostile = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		expect(() => createSourceProbe(hostile)).not.toThrow();
		expect(createSourceProbe(hostile).ok).toBe(false);
	});

	test('keeps cheap probing transport-free', () => {
		let transportCalls = 0;
		const transport = (): never => {
			transportCalls += 1;
			throw new Error('transport must not run during probe');
		};
		const adapter: SourceAdapter = {
			id: 'fixture.adapter',
			canHandle: (probe): SourceSelectionResult<SourceMatch> => {
				const match = createSourceMatch({
					applicable: probe.url.includes('example.test'),
					specificity: 10,
					requirements: [],
					explanation: 'host match',
				});
				if (!match.ok) throw new Error(match.error.message);
				return match;
			},
			load: async () => {
				transport();
				throw new Error('unreachable');
			},
		};
		const probe = createSourceProbe({
			url: 'https://example.test/article',
			capabilities: [],
			domHints: [],
		});
		expect(probe.ok).toBe(true);
		if (!probe.ok) return;

		const match = adapter.canHandle(probe.value);
		expect(match.ok).toBe(true);
		expect(transportCalls).toBe(0);
	});

	test('validates and freezes match metadata', () => {
		const result = createSourceMatch({
			applicable: true,
			specificity: 2.5,
			requirements: ['credentials'],
			explanation: 'requires an authenticated origin',
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(Object.isFrozen(result.value)).toBe(true);
		expect(Object.isFrozen(result.value.requirements)).toBe(true);

		for (const input of [
			{ applicable: true, specificity: -1, requirements: [], explanation: 'x' },
			{ applicable: true, specificity: Number.NaN, requirements: [], explanation: 'x' },
			{ applicable: true, specificity: 1, requirements: ['fetch'], explanation: 'x' },
			{ applicable: true, specificity: 1, requirements: ['network', 'network'], explanation: 'x' },
			{ applicable: true, specificity: 1, requirements: [], explanation: 'x', extra: true },
		]) {
			expect(createSourceMatch(input).ok).toBe(false);
		}
		const hostile = new Proxy({}, { ownKeys: () => { throw new Error('hostile keys'); } });
		expect(() => createSourceMatch(hostile)).not.toThrow();
	});

	test('represents every load outcome status and enforces its invariants', () => {
		const success = createSourceLoadOutcome({ status: 'success', document: sourceDocument() });
		const notApplicable = createSourceLoadOutcome({ status: 'not-applicable', reason: 'page changed' });
		const unauthorized = createSourceLoadOutcome({ status: 'unauthorized', reason: 'login required' });
		const incomplete = createSourceLoadOutcome({
			status: 'incomplete',
			reason: 'partial response',
			missingReasons: ['incomplete-data'],
			document: sourceDocument(),
		});
		const failed = createSourceLoadOutcome({
			status: 'failed',
			error: { code: 'timeout', message: 'request timed out' },
		});

		expect(success.ok && success.value.status).toBe('success');
		expect(notApplicable.ok && notApplicable.value.status).toBe('not-applicable');
		expect(unauthorized.ok && unauthorized.value.status).toBe('unauthorized');
		expect(incomplete.ok && incomplete.value.status).toBe('incomplete');
		expect(failed.ok && failed.value.status).toBe('failed');
		if (success.ok) expect(Object.isFrozen(success.value)).toBe(true);
		if (incomplete.ok && incomplete.value.status === 'incomplete') {
			expect(Object.isFrozen(incomplete.value.missingReasons)).toBe(true);
		}
		if (failed.ok && failed.value.status === 'failed') {
			expect(Object.isFrozen(failed.value.error)).toBe(true);
		}

		const exhaustive = (outcome: SourceLoadOutcome): string => {
			switch (outcome.status) {
				case 'success':
					return outcome.document.source.kind;
				case 'not-applicable':
				case 'unauthorized':
				case 'incomplete':
					return outcome.reason;
				case 'failed':
					return outcome.error.code;
			}
		};
		if (!success.ok || !notApplicable.ok || !unauthorized.ok || !incomplete.ok || !failed.ok) {
			throw new Error('expected all load outcome variants to be valid');
		}
		expect(exhaustive(success.value)).toBe('api');
		expect(exhaustive(notApplicable.value)).toBe('page changed');
		expect(exhaustive(unauthorized.value)).toBe('login required');
		expect(exhaustive(incomplete.value)).toBe('partial response');
		expect(exhaustive(failed.value)).toBe('timeout');
	});

	test('rejects malformed or forbidden load results', () => {
		const cases = [
			{ input: { status: 'success' }, code: 'success-requires-document' },
			{ input: { status: 'not-applicable' }, code: 'wrong-type' },
			{ input: { status: 'unauthorized', reason: 'no', document: sourceDocument() }, code: 'outcome-forbidden-document' },
			{ input: { status: 'incomplete', reason: 'partial', missingReasons: [] }, code: 'incomplete-requires-reason' },
			{ input: { status: 'failed' }, code: 'failed-requires-error' },
			{ input: { status: 'failed', error: { code: 'x', message: 'x' }, reason: 'stray' }, code: 'undeclared-field' },
			{ input: { status: 'unknown', reason: 'x' }, code: 'unknown-load-status' },
		];

		for (const { input, code } of cases) {
			const result = createSourceLoadOutcome(input);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error.code).toBe(code);
		}
		const hostile = new Proxy({}, { get: () => { throw new Error('hostile getter'); } });
		expect(() => createSourceLoadOutcome(hostile)).not.toThrow();
		expect(createSourceLoadOutcome(hostile).ok).toBe(false);
	});
});
