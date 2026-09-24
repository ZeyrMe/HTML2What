import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../src/core/pipeline/orchestrator', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../src/core/pipeline/orchestrator')>();
	return {
		...actual,
		runOrchestrator: vi.fn(actual.runOrchestrator)
	};
});

import { Defuddle } from '../helpers/legacy-facade';
import { createApplicationExtraction } from '../../src/application/extract';
import { ATTEMPT_POLICY_RULES } from '../../src/core/pipeline/attempt-policy';
import { OrchestratorAbortError, runOrchestrator } from '../../src/core/pipeline/orchestrator';
import { parseDocument } from '../helpers';

const orchestratorSpy = vi.mocked(runOrchestrator);

function shortDocument() {
	const hiddenWords = Array.from({ length: 40 }, (_, index) => `hidden-${index}`).join(' ');
	return parseDocument(
		`<html><body><article><p>tiny</p></article><div style="display:none">${hiddenWords}</div></body></html>`,
		'https://takeover.example/article'
	);
}

describe('RFC-2401 Story B engine takeover', () => {
	beforeEach(() => {
		orchestratorSpy.mockClear();
	});

	test('public Defuddle entry routes through the application use case and orchestrator', () => {
		const document = parseDocument(
			'<html><body><article><h1>Takeover</h1><p>This article has enough words to exercise the new production path without quality retries.</p></article></body></html>',
			'https://takeover.example/route'
		);

		new Defuddle(document, { useAsync: false }).parse();

		expect(orchestratorSpy).toHaveBeenCalled();
	});

	test('facade has no concrete pipeline, extractor, handler, or markdown imports', () => {
		const source = readFileSync(new URL('../helpers/legacy-facade.ts', import.meta.url), 'utf8');

		expect(source).not.toMatch(/from\s+['"][^'"]*(?:stages|handlers|extractors|markdown|removals|elements)\//);
		expect(source).not.toMatch(/\b(?:parseInternal|runOrchestratedPipeline)\s*\(/);
		expect(source).not.toMatch(/if\s*\(\s*result\.wordCount/);
	});

	test('use case applies the frozen AttemptPolicy and records triggered rules', () => {
		const extraction = createApplicationExtraction({
			document: shortDocument(),
			options: { debug: true, useAsync: false }
		});

		const result = extraction.extract();
		const ruleIds = new Set(ATTEMPT_POLICY_RULES.map((rule) => rule.id));

		expect(result.attempts?.length).toBeGreaterThan(0);
		expect(result.attempts?.every((attempt) => ruleIds.has(attempt.rule as typeof ATTEMPT_POLICY_RULES[number]['id']))).toBe(true);
		expect(result.attempts?.[0]?.rule).toBe('partial-selector');
	});

	test('quality attempts use independent working documents and leave the source untouched', () => {
		const document = shortDocument();
		const before = document.documentElement.outerHTML;

		new Defuddle(document, { useAsync: false }).parse();

		const clones = orchestratorSpy.mock.calls
			.map(([input]) => (input as { clone?: Document }).clone)
			.filter((clone): clone is Document => clone !== undefined);

		expect(clones.length).toBeGreaterThan(1);
		expect(new Set(clones).size).toBe(clones.length);
		expect(document.documentElement.outerHTML).toBe(before);
	});

	test('application request URL overrides options and an aborted request never starts extraction', () => {
		const document = parseDocument('<html><body><p>request</p></body></html>', 'https://document.example/page');
		const controller = new AbortController();
		const extraction = createApplicationExtraction({
			document,
			url: 'https://request.example/page',
			options: { url: 'https://options.example/page', useAsync: false },
			signal: controller.signal
		});

		expect(extraction.effectiveUrl).toBe('https://request.example/page');
		controller.abort();
		expect(() => extraction.extract()).toThrow(OrchestratorAbortError);
		expect(orchestratorSpy).not.toHaveBeenCalled();
	});
});
