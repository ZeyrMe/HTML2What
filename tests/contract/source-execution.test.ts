import { afterEach, describe, expect, test, vi } from 'vitest';
import { ExtractorRegistry } from '../../src/extractor-registry';
import type { SourceExtractor, SourceExtractorOutput } from '../../src/sources/contracts';
import {
	findAsyncExtractor,
	findExtractor,
	findPreferredAsyncExtractor,
	getExtractorId,
	runAsyncExtractor,
	runPreferredAsyncExtractor,
	runSyncExtractor
} from '../../src/sources/execution';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 — source-owned execution contract (focused behavior lock).
 *
 * `src/sources/execution.ts` owns lookup, sync/async execution, extractor
 * id, and the frozen execution unions. These tests lock the historical
 * behavior: registry lookup forwarding order, canExtract/canExtractAsync/
 * prefersAsync probing, extract/extractAsync execution, extractor id
 * derivation, selector hit/miss/invalid-selector paths, variable freezing,
 * and exception propagation.
 */

const URL = 'https://execution-contract.example/article';

function makeDocument(): Document {
	return parseDocument(
		'<!doctype html><html><body><article id="main"><p>content</p></article></body></html>',
		URL
	);
}

class FakeExtractor implements SourceExtractor {
	constructor(
		readonly output: () => Partial<SourceExtractorOutput>,
		readonly probe = true
	) {}
	canExtract(): boolean {
		return this.probe;
	}
	canExtractAsync(): boolean {
		return this.probe;
	}
	prefersAsync(): boolean {
		return false;
	}
	extract(): SourceExtractorOutput {
		const out = this.output();
		return {
			content: out.content ?? '',
			contentHtml: out.contentHtml ?? '',
			contentSelector: out.contentSelector,
			variables: out.variables
		};
	}
	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

describe('source execution contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('lookups forward registry arguments verbatim', () => {
		const document = makeDocument();
		const handle = new FakeExtractor(() => ({}));
		const spies = [
			vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(handle),
			vi.spyOn(ExtractorRegistry, 'findAsyncExtractor').mockReturnValue(handle),
			vi.spyOn(ExtractorRegistry, 'findPreferredAsyncExtractor').mockReturnValue(handle)
		];
		const schemaOrgData = { '@type': 'Article' };
		const options = { includeReplies: 'extractors' } as never;

		expect(findExtractor(document, URL, schemaOrgData, options)).toBe(handle);
		expect(findAsyncExtractor(document, URL, schemaOrgData, options)).toBe(handle);
		expect(findPreferredAsyncExtractor(document, URL, schemaOrgData, options)).toBe(handle);
		expect(spies[0]).toHaveBeenCalledWith(document, URL, schemaOrgData, options);
		expect(spies[1]).toHaveBeenCalledWith(document, URL, schemaOrgData, options);
		expect(spies[2]).toHaveBeenCalledWith(document, URL, schemaOrgData, options);
	});

	test('extractor id derivation strips the Extractor suffix and lowercases', () => {
		const handle: SourceExtractor = {
			constructor: { name: 'RedditExtractor' },
			canExtract: () => true,
			canExtractAsync: () => true,
			prefersAsync: () => false,
			extract: () => ({ content: '', contentHtml: '', variables: undefined }),
			extractAsync: async () => ({ content: '', contentHtml: '', variables: undefined })
		};
		expect(getExtractorId(handle)).toBe('reddit');
	});

	test('sync run: none on lookup miss and on failed re-probe', () => {
		const document = makeDocument();
		const miss = vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(null);
		expect(runSyncExtractor(document, URL)).toEqual({ kind: 'none' });
		expect(Object.isFrozen(runSyncExtractor(document, URL))).toBe(true);
		miss.mockRestore();

		const failing = new FakeExtractor(() => ({}), false);
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(failing);
		expect(runSyncExtractor(document, URL)).toEqual({ kind: 'none' });
	});

	test('sync run: selector hit, selector miss, and html stage classification', () => {
		const document = makeDocument();
		const extractor = new FakeExtractor(() => ({ contentSelector: 'article#main' }));
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(extractor);

		const hit = runSyncExtractor(document, URL);
		expect(hit.kind).toBe('stage');
		if (hit.kind !== 'stage') return;
		expect(hit.extractorId).toBe('fake');
		expect(hit.stage).toEqual({ kind: 'selector', contentSelector: 'article#main', matched: true });
		expect(Object.isFrozen(hit)).toBe(true);
		expect(Object.isFrozen(hit.stage)).toBe(true);
		expect(Object.isFrozen(hit.variables)).toBe(true);

		const missExtractor = new FakeExtractor(() => ({ contentSelector: 'article#absent' }));
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(missExtractor);
		const missRun = runSyncExtractor(document, URL);
		expect(missRun.kind).toBe('stage');
		if (missRun.kind !== 'stage') return;
		expect(missRun.stage).toEqual({ kind: 'selector', contentSelector: 'article#absent', matched: false });

		const htmlExtractor = new FakeExtractor(() => ({ contentHtml: '<p>direct</p>', variables: { title: 'T' } }));
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(htmlExtractor);
		const htmlRun = runSyncExtractor(document, URL);
		expect(htmlRun.kind).toBe('stage');
		if (htmlRun.kind !== 'stage') return;
		expect(htmlRun.stage).toEqual({ kind: 'html', contentHtml: '<p>direct</p>' });
		expect(htmlRun.variables).toEqual({ title: 'T' });
	});

	test('sync run: invalid selector becomes selector-adapt-error after extraction', () => {
		const document = makeDocument();
		const extractor = new FakeExtractor(() => ({ contentSelector: 'article#[' }));
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(extractor);

		const run = runSyncExtractor(document, URL);
		expect(run.kind).toBe('selector-adapt-error');
		if (run.kind !== 'selector-adapt-error') return;
		expect(run.extractorId).toBe('fake');
		expect(run.error).toBeInstanceOf(Error);
	});

	test('sync run: extract() exceptions propagate unhandled', () => {
		const document = makeDocument();
		const boom = new Error('extract boom');
		const extractor = new FakeExtractor(() => {
			throw boom;
		});
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockReturnValue(extractor);
		expect(() => runSyncExtractor(document, URL)).toThrow(boom);
	});

	test('async runs return frozen executions with id and variables', async () => {
		const document = makeDocument();
		const extractor = new FakeExtractor(() => ({ contentHtml: '<p>async</p>', variables: { k: 'v' } }));
		const asyncSpy = vi.spyOn(ExtractorRegistry, 'findAsyncExtractor').mockReturnValue(extractor);
		const preferredSpy = vi.spyOn(ExtractorRegistry, 'findPreferredAsyncExtractor').mockReturnValue(extractor);

		const run = await runAsyncExtractor(document, URL);
		expect(run).toEqual({ extractorId: 'fake', contentHtml: '<p>async</p>', variables: { k: 'v' } });
		expect(Object.isFrozen(run)).toBe(true);
		expect(Object.isFrozen(run?.variables)).toBe(true);
		expect(asyncSpy).toHaveBeenCalledWith(document, URL, undefined, undefined);

		const preferred = await runPreferredAsyncExtractor(document, URL);
		expect(preferred).toEqual(run);
		expect(preferredSpy).toHaveBeenCalledWith(document, URL, undefined, undefined);
	});

	test('async runs return null on lookup miss; extractAsync exceptions propagate', async () => {
		const document = makeDocument();
		vi.spyOn(ExtractorRegistry, 'findAsyncExtractor').mockReturnValue(null);
		vi.spyOn(ExtractorRegistry, 'findPreferredAsyncExtractor').mockReturnValue(null);
		expect(await runAsyncExtractor(document, URL)).toBeNull();
		expect(await runPreferredAsyncExtractor(document, URL)).toBeNull();

		const boom = new Error('async boom');
		const extractor = new FakeExtractor(() => {
			throw boom;
		});
		vi.spyOn(ExtractorRegistry, 'findAsyncExtractor').mockReturnValue(extractor);
		await expect(runAsyncExtractor(document, URL)).rejects.toThrow(boom);
	});
});
