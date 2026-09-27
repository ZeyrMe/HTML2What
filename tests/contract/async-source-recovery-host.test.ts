import { describe, expect, test, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	tryAsyncSourceExtraction,
	type AsyncSourceRecoveryHost
} from '../../src/application/async-source-recovery';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { createExtractionRuntimeBase } from '../../src/application/runtime';
import {
	createAsyncSourceRecoveryHost,
	getRuntimeMetaTags,
	getRuntimeMetadata
} from '../../src/application/runtime-hosts';
import type { CanonicalExtractorIncumbentMetadata } from '../../src/stages/canonical-extractor-output';
import type { ExtractorRunner } from '../../src/sources/execution';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 Story B: async source-extractor fallback as an explicit
 * application recovery helper (src/application/async-source-recovery.ts).
 *
 * The fallback sequencing moved out of the historical runtime shell (the implicit
 * `tryAsyncSourceExtractorCanonical` method is gone) into a pure function
 * over a minimal explicit host port. These tests lock:
 *
 * - the runtime host layer no longer defines/owns the async fallback method
 *   (fail-closed);
 * - the production wiring lives in `src/application/extract.ts`;
 * - the helper's host surface is closed (working document, resolved and
 *   explicit URL, extractor options, schema.org data, metadata cache,
 *   debug flag);
 * - a `null` runner result returns `null` without touching the caches;
 * - a successful runner execution builds the canonical extractor output
 *   with the host-supplied URL/options/metadata;
 * - a throwing runner (or host getter) returns `null` and never propagates;
 * - the meta/metadata caches on the session extract at most once.
 * - no `DefuddleResponse` / compatibility alias / new public API is
 *   introduced.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

const HOST_URL = 'https://example.test/async-source-recovery';

// Compile-time lock: the host surface is exactly the seven explicit ports.
type _HostKeys = keyof AsyncSourceRecoveryHost;
const _hostKeys: _HostKeys[] = [
	'getWorkingDocument',
	'getResolvedUrl',
	'getExplicitUrl',
	'getSchemaOrgData',
	'getSourceExtractorOptions',
	'getMetadata',
	'isDebug'
];
void _hostKeys;

interface RecordedCall {
	readonly op: string;
	readonly args: readonly unknown[];
}

/** Fake host recording every port call in order. */
function recordingHost(options: {
	doc?: Document;
	resolvedUrl?: string;
	explicitUrl?: string | undefined;
	schemaOrgData?: unknown;
	extractorOptions?: { includeReplies?: unknown; language?: unknown; fetch?: unknown };
	metadata?: CanonicalExtractorIncumbentMetadata;
	debug?: boolean;
}): { host: AsyncSourceRecoveryHost; calls: RecordedCall[] } {
	const doc =
		options.doc ??
		parseDocument('<!doctype html><html><body><p>working</p></body></html>', HOST_URL);
	const calls: RecordedCall[] = [];
	const host: AsyncSourceRecoveryHost = {
		getWorkingDocument: () => {
			calls.push({ op: 'getWorkingDocument', args: [] });
			return doc;
		},
		getResolvedUrl: () => {
			calls.push({ op: 'getResolvedUrl', args: [] });
			return options.resolvedUrl ?? HOST_URL;
		},
		getExplicitUrl: () => {
			calls.push({ op: 'getExplicitUrl', args: [] });
			return options.explicitUrl ?? HOST_URL;
		},
		getSchemaOrgData: () => {
			calls.push({ op: 'getSchemaOrgData', args: [] });
			return options.schemaOrgData ?? {};
		},
		getSourceExtractorOptions: () => {
			calls.push({ op: 'getSourceExtractorOptions', args: [] });
			return {
				includeReplies: options.extractorOptions?.includeReplies ?? 'extractors',
				language: options.extractorOptions?.language,
				fetch: options.extractorOptions?.fetch
			} as AsyncSourceRecoveryHost['getSourceExtractorOptions'] extends () => infer R ? R : never;
		},
		getMetadata: () => {
			calls.push({ op: 'getMetadata', args: [] });
			return (
				options.metadata ?? {
					title: 'Host Title',
					description: 'Host description',
					author: 'host',
					published: '2024-01-01',
					site: 'example.test',
					language: 'en'
				}
			);
		},
		isDebug: () => {
			calls.push({ op: 'isDebug', args: [] });
			return options.debug ?? false;
		}
	};
	return { host, calls };
}

const execution = (overrides: Partial<{ contentHtml: string; variables: Record<string, string>; extractorId: string }> = {}) => ({
	contentHtml: overrides.contentHtml ?? '<p>Async extractor content body words</p>',
	variables: overrides.variables,
	extractorId: overrides.extractorId ?? 'test-extractor'
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 Story B — async source recovery application helper', () => {
	test('fail-closed: the runtime host layer no longer defines tryAsyncSourceExtractorCanonical', () => {
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).not.toContain('tryAsyncSourceExtractorCanonical');
		expect(hosts).not.toContain('ExtractorRunner');
		expect(hosts).not.toContain('runAsyncExtractor');
		expect(hosts).not.toContain('runPreferredAsyncExtractor');
	});

	test('fail-closed: helper exists, is session-free, and production wiring lives in the application use case', () => {
		const helper = read('src/application/async-source-recovery.ts');
		expect(helper).toContain('export async function tryAsyncSourceExtraction');
		expect(helper).toContain('export interface AsyncSourceRecoveryHost');
		expect(helper).not.toContain('DefuddleResponse');
		expect(helper).not.toContain('ExtractionSession');
		expect(helper).not.toContain("from './extraction-session'");
		expect(helper).not.toContain('runOrchestrator');

		const extract = read('src/application/extract.ts');
		expect(extract).toContain("from './async-source-recovery'");
		expect(extract).toContain('tryAsyncSourceExtraction(');
		// RFC-7201 Story C: the host factory moved to the consolidated host
		// module; the use case consumes it from there.
		expect(extract).toContain("from './runtime-hosts'");
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).toContain("from './async-source-recovery'");
		expect(hosts).toContain('createAsyncSourceRecoveryHost(');

		// The helper is not part of the public API surface.
		for (const entry of ['src/node.ts', 'src/browser.ts', 'src/api/index.ts', 'src/api/read.ts', 'src/api/contracts.ts']) {
			const source = read(entry);
			expect(source).not.toContain('async-source-recovery');
			expect(source).not.toContain('tryAsyncSourceExtraction');
		}
	});

	test('runner null: returns null, forwards doc/url/schema/options verbatim, and never touches the metadata cache', async () => {
		const { host, calls } = recordingHost({ resolvedUrl: HOST_URL, explicitUrl: HOST_URL });
		const runner = vi.fn<ExtractorRunner>(async () => null);

		const result = await tryAsyncSourceExtraction(host, runner);

		expect(result).toBeNull();
		expect(runner).toHaveBeenCalledTimes(1);
		const [docArg, urlArg, schemaArg, optsArg] = runner.mock.calls[0]!;
		expect(docArg).toBe(host.getWorkingDocument());
		expect(urlArg).toBe(HOST_URL);
		expect(schemaArg).toEqual({});
		expect(optsArg).toMatchObject({ includeReplies: 'extractors' });
		// Fail-closed: no output construction after a null execution.
		expect(calls.some((c) => c.op === 'getMetadata')).toBe(false);
		expect(calls.some((c) => c.op === 'isDebug')).toBe(false);
	});

	test('runner success: builds the canonical extractor output from host data', async () => {
		const { host, calls } = recordingHost({
			resolvedUrl: 'https://runner.example/x',
			explicitUrl: 'https://explicit.example/y',
			metadata: {
				title: 'Incumbent',
				description: 'd',
				author: 'a',
				published: '2020-02-02',
				site: 'site.test',
				language: 'en'
			},
			extractorOptions: { includeReplies: 'none', language: 'fr' },
			debug: true
		});
		const runner = vi.fn<ExtractorRunner>(async () =>
			execution({
				contentHtml: '<p>Resolved body with words here</p>',
				variables: { title: 'Extractor Title', customVar: 'keep' },
				extractorId: 'site-extractor'
			})
		);

		const result = (await tryAsyncSourceExtraction(host, runner)) as CanonicalStageExport;

		expect(result).not.toBeNull();
		// Truthy extractor variables win over incumbent metadata.
		expect(result.metadata.title).toBe('Extractor Title');
		expect(result.metadata.author).toBe('a');
		expect(result.extractorType).toBe('site-extractor');
		expect(result.variables).toEqual({ customVar: 'keep' });
		expect(result.contentHtml).toContain('Resolved body with words here');
		expect(result.observability.wordCount).toBeGreaterThan(0);
		// Runner saw the host-resolved URL and extractor options.
		expect(runner.mock.calls[0]![1]).toBe('https://runner.example/x');
		expect(runner.mock.calls[0]![3]).toMatchObject({ includeReplies: 'none', language: 'fr' });
		// Output construction consulted metadata + debug exactly once.
		expect(calls.filter((c) => c.op === 'getMetadata')).toHaveLength(1);
		expect(calls.filter((c) => c.op === 'isDebug')).toHaveLength(1);
	});

	test('runner throw: returns null and never propagates', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { host } = recordingHost({});
		const runner = vi.fn<ExtractorRunner>(async () => {
			throw new Error('extractor exploded');
		});

		const result = await tryAsyncSourceExtraction(host, runner);

		expect(result).toBeNull();
		expect(errorSpy).toHaveBeenCalledWith(
			'Error in canonical async extraction:',
			expect.any(Error)
		);
	});

	test('host getter throw: returns null and never propagates', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { host } = recordingHost({});
		host.getMetadata = () => {
			throw new Error('cache exploded');
		};
		const runner = vi.fn<ExtractorRunner>(async () => execution());

		await expect(tryAsyncSourceExtraction(host, runner)).resolves.toBeNull();
	});

	test('session caches: meta/metadata getters extract at most once', () => {
		const doc = parseDocument(
			`<!doctype html><html><head><title>Cache</title><meta name="author" content="c"></head>
			<body><p>body</p></body></html>`,
			HOST_URL
		);
		const runtime = createExtractionRuntimeBase(doc, { url: HOST_URL });

		const metaA = getRuntimeMetaTags(runtime);
		const metaB = getRuntimeMetaTags(runtime);
		expect(metaA).toBe(metaB);

		const mdA = getRuntimeMetadata(runtime);
		const mdB = getRuntimeMetadata(runtime);
		expect(mdA).toBe(mdB);
		expect(mdA.title).toBe('Cache');
		expect(mdA.author).toBe('c');
	});
});
