import { describe, expect, test } from 'vitest';
import { createSourceDocument, type SourceDocument } from '../../src/sources/contracts';
import {
	createSourceMatch,
	createSourceProbe,
	type SourceLoadOutcome,
	type SourceMatch,
	type SourceSelectionResult,
} from '../../src/sources/selection/contracts';
import {
	loadSourceDocument,
} from '../../src/sources/selection/orchestrator';
import type { SourceAdapterRegistration } from '../../src/sources/selection/selector';

function sourceDocument(kind: 'dom' | 'api' = 'dom'): SourceDocument {
	const result = createSourceDocument({
		document: { URL: 'https://example.test/article' },
		kind,
		effectiveUrl: 'https://example.test/article',
		urlSource: 'explicit',
		completeness: 'complete',
		missingReasons: [],
		provenance: [],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function probe(capabilities: readonly ('network' | 'credentials')[] = []) {
	const result = createSourceProbe({
		url: 'https://example.test/article',
		capabilities,
		domHints: [],
	});
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

function match(specificity: number, requirements: SourceMatch['requirements'] = []): SourceSelectionResult<SourceMatch> {
	return createSourceMatch({
		applicable: true,
		specificity,
		requirements,
		explanation: 'fixture source',
	});
}

function registration(
	id: string,
	priority: number,
	matchResult: SourceSelectionResult<SourceMatch>,
	load: (input: unknown) => Promise<unknown>,
): SourceAdapterRegistration {
	return { id, priority, canHandle: () => matchResult, load };
}

function domRegistration(load: (input: unknown) => Promise<unknown>): SourceAdapterRegistration {
	return registration('defuddle.dom', 0, match(0), load);
}

function success(kind: 'dom' | 'api' = 'dom'): SourceLoadOutcome {
	return { status: 'success', document: sourceDocument(kind) };
}

function failure(status: Exclude<SourceLoadOutcome['status'], 'success' | 'incomplete'>): SourceLoadOutcome {
	if (status === 'failed') return { status, error: { code: 'fixture-failed', message: 'failed' } };
	return { status, reason: status };
}

describe('RFC-4102 Story C source fallback orchestration', () => {
	test('uses a complete API result once and never loads DOM afterward', async () => {
		let apiLoads = 0;
		let domLoads = 0;
		let receivedSignal: unknown;
		const controller = new AbortController();
		const result = await loadSourceDocument({
			probe: probe(['network']),
			adapters: [
				registration('fixture.api', 10, match(10, ['network']), async (input) => {
					apiLoads += 1;
					receivedSignal = (input as { signal?: unknown }).signal;
					return success('api');
				}),
				domRegistration(async () => {
					domLoads += 1;
					return success('dom');
				}),
			],
			signal: controller.signal,
		});

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.adapterId).toBe('fixture.api');
		expect(result.viaDomFallback).toBe(false);
		expect(Object.isFrozen(result)).toBe(true);
		expect(result.document.source.kind).toBe('api');
		expect(apiLoads).toBe(1);
		expect(domLoads).toBe(0);
		expect(receivedSignal).toBe(controller.signal);
		expect(result.attempts).toHaveLength(1);
		expect(result.attempts[0]).toMatchObject({ status: 'success', fellBack: false });
	});

	test.each(['not-applicable', 'unauthorized', 'incomplete', 'failed'] as const)(
		'falls back to DOM after %s',
		async (status) => {
			let domLoads = 0;
			const result = await loadSourceDocument({
				probe: probe(['network']),
				adapters: [
					registration('fixture.api', 10, match(10), async () => {
						if (status === 'incomplete') {
							return {
								status,
								reason: 'partial',
								missingReasons: ['incomplete-data'],
							};
						}
						return failure(status);
					}),
					domRegistration(async () => {
						domLoads += 1;
						return success('dom');
					}),
				],
			});

			expect(result.status).toBe('success');
			if (result.status !== 'success') return;
			expect(result.viaDomFallback).toBe(true);
			expect(result.adapterId).toBe('defuddle.dom');
			expect(result.document.source.kind).toBe('dom');
			expect(result.attempts.map((attempt) => attempt.status)).toEqual([status, 'success']);
			expect(result.attempts[0]?.fellBack).toBe(true);
			expect(domLoads).toBe(1);
		},
	);

	test('turns thrown and malformed adapter outcomes into typed load-error attempts', async () => {
		let domLoads = 0;
		const result = await loadSourceDocument({
			probe: probe(),
			adapters: [
				registration('fixture.throwing', 10, match(10), async () => {
					throw new Error('boom');
				}),
				registration('fixture.malformed', 9, match(9), async () => ({ status: 'success' })),
				domRegistration(async () => {
					domLoads += 1;
					return success();
				}),
			],
		});

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.attempts.map((attempt) => attempt.status)).toEqual([
			'load-error',
			'load-error',
			'success',
		]);
		expect(result.attempts[0]?.detail).toContain('boom');
		expect(domLoads).toBe(1);
	});

	test('stops before loading when already aborted and when aborted during a load', async () => {
		const before = new AbortController();
		before.abort('before');
		let beforeLoads = 0;
		const beforeResult = await loadSourceDocument({
			probe: probe(),
			adapters: [
				registration('fixture.api', 10, match(10), async () => {
					beforeLoads += 1;
					return success('api');
				}),
				domRegistration(async () => success()),
			],
			signal: before.signal,
		});
			expect(beforeResult.status).toBe('aborted');
			expect(beforeLoads).toBe(0);

		const during = new AbortController();
		let duringApiLoads = 0;
		let duringDomLoads = 0;
		const duringResult = await loadSourceDocument({
			probe: probe(['network']),
			adapters: [
				registration('fixture.api', 10, match(10), async () => {
					duringApiLoads += 1;
					during.abort('during');
					return failure('failed');
				}),
				domRegistration(async () => {
					duringDomLoads += 1;
					return success();
				}),
			],
			signal: during.signal,
		});
		expect(duringResult.status).toBe('aborted');
		expect(duringApiLoads).toBe(1);
		expect(duringDomLoads).toBe(0);

		const after = new AbortController();
		let afterDomLoads = 0;
		const afterResult = await loadSourceDocument({
			probe: probe(['network']),
			adapters: [
				registration('fixture.api', 10, match(10), async () => {
					after.abort('after-load');
					return success('api');
				}),
				domRegistration(async () => {
					afterDomLoads += 1;
					return success();
				}),
			],
			signal: after.signal,
		});
		expect(afterResult.status).toBe('aborted');
		expect(afterDomLoads).toBe(0);
		if (afterResult.status === 'aborted') {
			expect(afterResult.attempts[0]).toMatchObject({ status: 'success', fellBack: true });
		}
	});

	test('supports pure DOM operation without capabilities and reports exhausted DOM failure', async () => {
		const domOnly = await loadSourceDocument({
			probe: probe(),
			adapters: [domRegistration(async () => success())],
		});
		expect(domOnly.status).toBe('success');
		if (domOnly.status === 'success') expect(domOnly.viaDomFallback).toBe(true);

		const exhausted = await loadSourceDocument({
			probe: probe(),
			adapters: [domRegistration(async () => failure('failed'))],
		});
		expect(exhausted.status).toBe('exhausted');
		expect(Object.isFrozen(exhausted)).toBe(true);
		if (exhausted.status === 'exhausted') {
			expect(exhausted.attempts).toHaveLength(1);
			expect(exhausted.detail).toContain('defuddle.dom');
		}
	});

	test('fails closed for malformed orchestrator input', async () => {
		const result = await loadSourceDocument({ adapters: [], probe: probe(), extra: true });
		expect(result.status).toBe('invalid-input');
		expect(Object.isFrozen(result)).toBe(true);
		if (result.status === 'invalid-input') expect(result.error.code).toBe('undeclared-field');
	});
});
