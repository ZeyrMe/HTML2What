import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../src/core/pipeline/orchestrator', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../src/core/pipeline/orchestrator')>();
	return {
		...actual,
		runOrchestrator: vi.fn(actual.runOrchestrator)
	};
});

import { createApplicationExtraction } from '../../src/application/extract';
import { runOrchestrator } from '../../src/core/pipeline/orchestrator';
import { parseDocument } from '../helpers';
import { read } from '../../src/node';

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

	test('public canonical read routes through the application use case and orchestrator', async () => {
		const result = await read(
			'<html><body><article><h1>Takeover</h1><p>This article has enough words to exercise the new production path without quality retries.</p></article></body></html>',
			{ url: 'https://takeover.example/route' },
		);

		expect(result.status).toBe('success');
		expect(orchestratorSpy).toHaveBeenCalled();
	});

	test('canonical extraction applies retry policy on independent attempts', async () => {
		const extraction = createApplicationExtraction({
			document: shortDocument(),
			options: { debug: true, disableAsyncSources: true }
		});

		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		expect(orchestratorSpy.mock.calls.length).toBeGreaterThan(1);
	});

	test('quality attempts use independent working documents and leave the source untouched', async () => {
		const document = shortDocument();
		const before = document.documentElement.outerHTML;

		const result = await read(document.documentElement.outerHTML, { url: 'https://takeover.example/article' });
		expect(result.status).toBe('success');

		const clones = orchestratorSpy.mock.calls
			.map(([input]) => (input as { clone?: Document }).clone)
			.filter((clone): clone is Document => clone !== undefined);

		expect(clones.length).toBeGreaterThan(1);
		expect(new Set(clones).size).toBe(clones.length);
		expect(document.documentElement.outerHTML).toBe(before);
	});

	test('application request URL overrides options and an aborted request never starts extraction', async () => {
		const document = parseDocument('<html><body><p>request</p></body></html>', 'https://document.example/page');
		const controller = new AbortController();
		const extraction = createApplicationExtraction({
			document,
			url: 'https://request.example/page',
			options: { url: 'https://options.example/page', disableAsyncSources: true },
			signal: controller.signal
		});

		expect(extraction.effectiveUrl).toBe('https://request.example/page');
		controller.abort();
		const result = await extraction.extractCanonicalAsync();
		expect(result).toEqual({
			status: 'failure',
			code: 'aborted',
			message: 'extraction was aborted before completion',
		});
		expect(orchestratorSpy).not.toHaveBeenCalled();
	});
});
