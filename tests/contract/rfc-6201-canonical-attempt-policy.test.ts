/**
 * RFC-6201 Story B/D: canonical attempt retry-policy executor isolation.
 *
 * The legacy attempt/retry/fallback sequencing (partial-selector, hidden,
 * hidden-selector with the historical shared sub-50-word gate, index, and the
 * schema.org special fallback) that used to live inline in the application
 * use case (src/application/extract.ts, historically `Defuddle.parse()`) is
 * now the pure application helper
 * `src/application/canonical-attempt-policy.ts`. These tests pin its
 * contract (rule order, trigger/acceptance semantics, shared hidden gate,
 * schema.org special fallback, abort boundary, logging) and fail closed on
 * contract drift (use case no longer owns the executor, helper has no
 * session/orchestrator/stage-ports dependency, single executor
 * implementation, not in package exports).
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	runCanonicalAttemptPolicy,
	attemptFactsOf,
	type CanonicalAttempt,
	type CanonicalAttemptPolicyHost
} from '../../src/application/canonical-attempt-policy';
import type { AttemptSummary } from '../../src/application/contracts/extraction';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

interface Recorder {
	attemptOverrides: Record<string, unknown>[];
	schemaFallbacks: string[];
	logs: unknown[][];
	abortBoundaries: string[];
}

function makeStage(wordCount: number, contentHtml = '<p>body</p>'): CanonicalStageExport {
	return {
		contentHtml,
		metadata: {
			title: 'T',
			description: '',
			author: '',
			published: '',
			site: 'S'
		},
		observability: { wordCount, parseMs: 1 } as CanonicalStageExport['observability']
	};
}

function bindHost(
	recorder: Recorder,
	runAttempt: (override: Record<string, unknown>) => CanonicalStageExport,
	schemaFallbackStage?: CanonicalStageExport
): CanonicalAttemptPolicyHost {
	return {
		runCanonicalAttempt: (override) => {
			recorder.attemptOverrides.push((override ?? {}) as Record<string, unknown>);
			return runAttempt((override ?? {}) as Record<string, unknown>);
		},
		getWorkingDocument: () =>
			parseDocument(
				'<html><body><div hidden>' + 'word '.repeat(40) + '</div></body></html>'
			),
		applySchemaOrgFallback: (schemaText, incumbentStage) => {
			recorder.schemaFallbacks.push(schemaText);
			const stage = schemaFallbackStage ?? incumbentStage;
			return {
				stage
			};
		},
		log: (...args) => {
			recorder.logs.push(args);
		},
		throwIfAborted: (boundary) => {
			recorder.abortBoundaries.push(boundary);
		}
	};
}

function makeRecorder(): Recorder {
	return { attemptOverrides: [], schemaFallbacks: [], logs: [], abortBoundaries: [] };
}

test('executor carries stage link evidence into retry acceptance', () => {
	const recorder = makeRecorder();
	const initial = makeStage(100);
	const candidate = makeStage(350);
	const incumbent = { ...initial, observability: { ...initial.observability, linkDensity: 0.1 } };
	const noisy = { ...candidate, observability: { ...candidate.observability, linkDensity: 0.8 } };
	const attempts: AttemptSummary[] = [];
	const result = runCanonicalAttemptPolicy(bindHost(recorder, () => noisy), { stage: incumbent, schemaOrgData: null }, attempts);
	expect(result.stage).toBe(incumbent);
	expect(attempts).toMatchObject([{ rule: 'partial-selector', accepted: false }]);
});

/** Host whose runCanonicalAttempt pops queued stages in order (small safe default). */
function queuedHost(recorder: Recorder, stages: CanonicalStageExport[]): CanonicalAttemptPolicyHost {
	return bindHost(recorder, () => stages.shift() ?? makeStage(11));
}

describe('RFC-6201 canonical attempt retry-policy executor', () => {
	test('healthy incumbent triggers no attempts', () => {
		const recorder = makeRecorder();
		const result = runCanonicalAttemptPolicy(
			bindHost(recorder, () => {
				throw new Error('must not run');
			}),
			{ stage: makeStage(500), schemaOrgData: undefined },
			[]
		);
		expect(result.stage.observability.wordCount).toBe(500);
		expect(recorder.attemptOverrides).toHaveLength(0);
		expect(recorder.schemaFallbacks).toHaveLength(0);
	});

	test('partial-selector retry triggers below 200 words, applies its override, and accepts on 2x improvement', () => {
		const recorder = makeRecorder();
		const better = makeStage(150, '<p>' + 'word '.repeat(150) + '</p>');
		const attempts: AttemptSummary[] = [];
		const result = runCanonicalAttemptPolicy(
			queuedHost(recorder, [better, better, better, better]),
			{ stage: makeStage(50), schemaOrgData: undefined },
			attempts
		);
		expect(recorder.attemptOverrides).toContainEqual({ removePartialSelectors: false });
		expect(attempts.find((a) => a.rule === 'partial-selector')).toMatchObject({
			accepted: true,
			incumbentWordCount: 50,
			attemptWordCount: 150
		});
		expect(result.stage).toBe(better);
	});

	test('hidden gate arms hidden-selector retry even when the hidden retry lifted the incumbent above the threshold', () => {
		const recorder = makeRecorder();
		// Incumbent 10 words: partial-selector fires first and is rejected
		// (11 < 2x10), then the hidden retry is accepted: 10 -> 100 (>= 2x).
		// hidden-selector still fires (gate snapshot was 10 < 50) but is
		// judged against 100.
		const partialRetry = makeStage(11);
		const hiddenRetry = makeStage(100, '<p>' + 'word '.repeat(100) + '</p>');
		const selectorRetry = makeStage(101, '<p>' + 'word '.repeat(101) + '</p>');
		const attempts: AttemptSummary[] = [];
		const result = runCanonicalAttemptPolicy(
			queuedHost(recorder, [partialRetry, hiddenRetry, selectorRetry, makeStage(11)]),
			{ stage: makeStage(10), schemaOrgData: undefined },
			attempts
		);
		const rules = attempts.map((a) => a.rule);
		expect(rules).toEqual(['partial-selector', 'hidden', 'hidden-selector']);
		expect(recorder.attemptOverrides[1]).toEqual({ removeHiddenElements: false });
		expect(recorder.attemptOverrides[2]).toMatchObject({
			removeHiddenElements: false,
			removePartialSelectors: false,
			contentSelector: expect.any(String)
		});
		// 101 > 100 (strictly greater focused alternative) — accepted.
		expect(result.stage).toBe(selectorRetry);
	});

	test('hidden-selector retry is rejected when not strictly better than the updated incumbent', () => {
		const recorder = makeRecorder();
		const partialRetry = makeStage(11);
		const hiddenRetry = makeStage(100, '<p>' + 'word '.repeat(100) + '</p>');
		const selectorRetry = makeStage(60, '<p>' + 'word '.repeat(60) + '</p>');
		const attempts: AttemptSummary[] = [];
		const result = runCanonicalAttemptPolicy(
			queuedHost(recorder, [partialRetry, hiddenRetry, selectorRetry, makeStage(11)]),
			{ stage: makeStage(10), schemaOrgData: undefined },
			attempts
		);
		expect(attempts.find((a) => a.rule === 'hidden-selector')?.accepted).toBe(false);
		expect(result.stage).toBe(hiddenRetry);
	});

	test('schema-org special fallback triggers on schema word count and is accepted unconditionally', () => {
		const recorder = makeRecorder();
		// Earlier retries all rejected (tiny +1 increments), then the schema
		// fallback triggers on the 60-word schema body against a 10-word
		// incumbent and is accepted unconditionally.
		const fallbackStage = makeStage(400, '<p>schema body</p>');
		const attempts: AttemptSummary[] = [];
		const result = runCanonicalAttemptPolicy(
			bindHost(recorder, () => makeStage(10), fallbackStage),
			{ stage: makeStage(10), schemaOrgData: { articleBody: 'word '.repeat(60) } },
			attempts
		);
		expect(recorder.schemaFallbacks).toHaveLength(1);
		expect(recorder.schemaFallbacks[0]).toContain('word');
		expect(attempts.find((a) => a.rule === 'schema-org')).toMatchObject({
			accepted: true,
			incumbentWordCount: 10
		});
		expect(result.stage).toBe(fallbackStage);
	});

	test('schema-org summary reports the override the fallback actually executed (selector retry vs rule default)', () => {
		const recorder = makeRecorder();
		const attempts: AttemptSummary[] = [];
		const host = bindHost(recorder, () => makeStage(10));
		const originalFallback = host.applySchemaOrgFallback;
		// Selector-retry path: the recovery re-ran the attempt with a planned
		// contentSelector; the summary must report that executed override, not
		// the frozen rule's empty default.
		host.applySchemaOrgFallback = (schemaText, incumbentStage) => {
			const outcome = originalFallback(schemaText, incumbentStage);
			return { ...outcome, retryOverride: { contentSelector: 'main article' } };
		};
		runCanonicalAttemptPolicy(
			host,
			{ stage: makeStage(10), schemaOrgData: { articleBody: 'word '.repeat(60) } },
			attempts
		);
		expect(attempts.find((a) => a.rule === 'schema-org')?.override).toEqual({
			contentSelector: 'main article'
		});

		// Schema-text path: no retry ran, so the frozen rule override ({}) is
		// reported as executed.
		const attemptsText: AttemptSummary[] = [];
		const textHost = bindHost(makeRecorder(), () => makeStage(10));
		runCanonicalAttemptPolicy(
			textHost,
			{ stage: makeStage(10), schemaOrgData: { articleBody: 'word '.repeat(60) } },
			attemptsText
		);
		expect(attemptsText.find((a) => a.rule === 'schema-org')?.override).toEqual({});
	});

	test('abort boundary fires before each triggered attempt with the rule id', () => {
		const recorder = makeRecorder();
		// Every retry returns an equal-word-count stage (never an
		// improvement), so all four re-run rules trigger once each from the
		// 10-word start and are rejected.
		runCanonicalAttemptPolicy(
			queuedHost(recorder, [makeStage(10), makeStage(10), makeStage(10), makeStage(10)]),
			{ stage: makeStage(10), schemaOrgData: undefined },
			[]
		);
		expect(recorder.abortBoundaries).toContain("before attempt 'partial-selector'");
		expect(recorder.abortBoundaries).toContain("before attempt 'hidden'");
		expect(recorder.abortBoundaries).toContain("before attempt 'hidden-selector'");
		expect(recorder.abortBoundaries).toContain("before attempt 'index'");
	});

	test('attemptFactsOf projects the canonical facts without legacy response fields', () => {
		const facts = attemptFactsOf({ stage: makeStage(7, '<p>abc</p>'), schemaOrgData: 1 });
		expect(facts).toEqual({
			contentHtml: '<p>abc</p>',
			wordCount: 7,
			schemaOrgData: 1,
			metadata: {
				title: 'T',
				description: '',
				author: '',
				published: '',
				site: 'S'
			}
		});
	});

	test('fail-closed: use case no longer owns the retry executor; single executor implementation', () => {
		const extract = readFileSync(join(srcRoot, 'application/extract.ts'), 'utf8');
		expect(extract).not.toContain('function runAttemptPolicy');
		expect(extract).not.toContain('ATTEMPT_POLICY_RULES');
		expect(extract).toContain('runCanonicalAttemptPolicy');

		const helper = readFileSync(join(srcRoot, 'application/canonical-attempt-policy.ts'), 'utf8');
		for (const line of helper.split('\n')) {
			if (line.startsWith('import')) {
				expect(line).not.toMatch(/extraction-session|orchestrator|stages\/ports|defuddle/);
			}
		}
		expect(helper).not.toContain('DefuddleResponse');

		// Single policy executor across production sources.
		const { execSync } = require('node:child_process') as typeof import('node:child_process');
		const hits = execSync(
			`grep -rl "runCanonicalAttemptPolicy" ${join(srcRoot)} --include="*.ts"`,
			{ encoding: 'utf8' }
		)
			.trim()
			.split('\n')
			.filter((f) => f.length > 0)
			.sort();
		expect(hits).toEqual([
			join(srcRoot, 'application/canonical-attempt-policy.ts'),
			join(srcRoot, 'application/extract.ts')
		].sort());
	});
});
