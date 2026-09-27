import { describe, expect, test, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	routeSyncSourceExtraction,
	type SyncExtractorRunner,
	type SyncSourceRecoveryHost,
	type SyncSourceRouting
} from '../../src/application/sync-source-recovery';
import type { ExtractorSyncRun } from '../../src/sources/execution';
import { prepareExtractionRuntime } from '../../src/application/runtime';
import { runCanonicalAttemptOnRuntime } from '../../src/application/runtime-hosts';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 Story B: synchronous source-extractor routing as an explicit
 * application helper (src/application/sync-source-recovery.ts).
 *
 * The routing branch moved out of the historical attempt body into a pure
 * function over a minimal explicit host port (plus an injectable sync
 * runner defaulting to `runSyncExtractor`). These tests lock:
 *
 * - the runtime host layer no longer inlines the sync routing (fail-closed);
 * - the helper is session-free and not part of the public API;
 * - the host surface is closed (nine explicit ports);
 * - `none` returns `none` without touching further caches;
 * - the html stage returns a canonical extractor output built from host
 *   data (metadata/debug/urls/options forwarded verbatim);
 * - the selector stage arms the extractor merge and rebuilds attempt
 *   options from the session base (overrides dropped, scoring/hidden
 *   removal disabled);
 * - `selector-adapt-error` arms the same merge and returns the original
 *   error for the owner to rethrow — never swallowed, never routed.
 * - parameter pass-through is verbatim (doc/url/schema/options).
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

const HOST_URL = 'https://example.test/sync-source-recovery';

// Compile-time lock: the host surface is exactly the nine explicit ports.
type _HostKeys = keyof SyncSourceRecoveryHost;
const _hostKeys: _HostKeys[] = [
	'getWorkingDocument',
	'getResolvedUrl',
	'getExplicitUrl',
	'getSchemaOrgData',
	'getSourceExtractorOptions',
	'getMetadata',
	'isDebug',
	'getBaseOptions',
	'getStartTime'
];
void _hostKeys;

interface RecordedCall {
	readonly op: string;
	readonly args: readonly unknown[];
}

const HOST_METADATA = {
	title: 'Host Title',
	description: 'Host description',
	author: 'host',
	published: '2024-01-01',
	site: 'example.test',
	language: 'en'
};

/** Fake host recording every port call in order. */
function recordingHost(options: {
	doc?: Document;
	resolvedUrl?: string;
	explicitUrl?: string | undefined;
	schemaOrgData?: unknown;
	baseOptions?: Record<string, unknown>;
	metadata?: typeof HOST_METADATA;
	debug?: boolean;
}): { host: SyncSourceRecoveryHost; calls: RecordedCall[] } {
	const doc =
		options.doc ??
		parseDocument('<!doctype html><html><body><p>working</p></body></html>', HOST_URL);
	const calls: RecordedCall[] = [];
	const host: SyncSourceRecoveryHost = {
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
				includeReplies: 'extractors',
				language: undefined,
				fetch: undefined
			};
		},
		getMetadata: () => {
			calls.push({ op: 'getMetadata', args: [] });
			return options.metadata ?? HOST_METADATA;
		},
		isDebug: () => {
			calls.push({ op: 'isDebug', args: [] });
			return options.debug ?? false;
		},
		getBaseOptions: () => {
			calls.push({ op: 'getBaseOptions', args: [] });
			return options.baseOptions ?? { removeLowScoring: true, removeHiddenElements: true };
		},
		getStartTime: () => {
			calls.push({ op: 'getStartTime', args: [] });
			return Date.now() - 50;
		}
	};
	return { host, calls };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 Story B — sync source routing application helper', () => {
	test('fail-closed: the runtime host layer no longer inlines the sync routing', () => {
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).not.toContain('runSyncExtractor(');
		expect(hosts).not.toContain("stageInput.kind === 'html'");
		expect(hosts).not.toContain("stageInput.contentSelector");
		expect(hosts).not.toContain('buildExtractorSelectorAttemptOptions');
		expect(hosts).toContain('executeCanonicalAttempt(');
		expect(read('src/application/canonical-attempt-execution.ts')).toContain('routeSyncSourceExtraction(');
	});

	test('fail-closed: helper exists, is session-free, and not part of the public API', () => {
		const helper = read('src/application/sync-source-recovery.ts');
		expect(helper).toContain('export function routeSyncSourceExtraction');
		expect(helper).toContain('export interface SyncSourceRecoveryHost');
		expect(helper).not.toContain('DefuddleResponse');
		expect(helper).not.toContain('ExtractionSession');
		expect(helper).not.toContain("from './extraction-session'");
		expect(helper).not.toContain('runOrchestrator');
		expect(helper).not.toContain('createStagePorts');

		// The helper is not part of the public API surface.
		for (const entry of ['src/node.ts', 'src/browser.ts', 'src/api/index.ts', 'src/api/read.ts', 'src/api/contracts.ts']) {
			const source = read(entry);
			expect(source).not.toContain('sync-source-recovery');
			expect(source).not.toContain('routeSyncSourceExtraction');
		}
	});

	test('no extractor: returns none and never touches the downstream caches', () => {
		const { host, calls } = recordingHost({});
		const runner = vi.fn<SyncExtractorRunner>((): ExtractorSyncRun => ({ kind: 'none' }));

		const routing = routeSyncSourceExtraction(host, runner);

		expect(routing.kind).toBe('none');
		expect(Object.isFrozen(routing)).toBe(true);
		expect(runner).toHaveBeenCalledTimes(1);
		// Fail-closed: nothing beyond the routing inputs is consulted.
		expect(calls.some((c) => c.op === 'getMetadata')).toBe(false);
		expect(calls.some((c) => c.op === 'getBaseOptions')).toBe(false);
		expect(calls.some((c) => c.op === 'getStartTime')).toBe(false);
	});

	test('html stage: returns the canonical extractor output built from host data', () => {
		const { host, calls } = recordingHost({
			metadata: { ...HOST_METADATA, title: 'Incumbent' },
			debug: true
		});
		const htmlRun: ExtractorSyncRun = Object.freeze({
			kind: 'stage',
			extractorId: 'site',
			variables: { title: 'Extractor Title', customVar: 'keep' },
			stage: Object.freeze({ kind: 'html', contentHtml: '<p>Html stage body words</p>' })
		});
		const runner = vi.fn<SyncExtractorRunner>(() => htmlRun);

		const routing = routeSyncSourceExtraction(host, runner);
		expect(routing.kind).toBe('html-output');
		const output = (routing as Extract<SyncSourceRouting, { kind: 'html-output' }>).output;

		// Truthy extractor variables win over incumbent metadata.
		expect(output.metadata.title).toBe('Extractor Title');
		expect(output.metadata.author).toBe('host');
		expect(output.extractorType).toBe('site');
		expect(output.variables).toEqual({ customVar: 'keep' });
		expect(output.contentHtml).toContain('Html stage body words');
		expect(output.observability.wordCount).toBeGreaterThan(0);
		// Output construction consulted exactly the output-building ports.
		expect(calls.filter((c) => c.op === 'getMetadata')).toHaveLength(1);
		expect(calls.filter((c) => c.op === 'isDebug')).toHaveLength(1);
		expect(calls.filter((c) => c.op === 'getExplicitUrl')).toHaveLength(1);
		expect(calls.filter((c) => c.op === 'getStartTime')).toHaveLength(1);
		// The selector rebuild must not run on the html branch.
		expect(calls.some((c) => c.op === 'getBaseOptions')).toBe(false);
	});

	test('selector stage: arms the merge and rebuilds options from the session base', () => {
		const { host } = recordingHost({
			baseOptions: {
				removeLowScoring: true,
				removeHiddenElements: true,
				contentSelector: 'old',
				markdown: 'keep-me'
			}
		});
		const selectorRun: ExtractorSyncRun = Object.freeze({
			kind: 'stage',
			extractorId: 'selector-site',
			variables: { title: 'Selector Title' },
			stage: Object.freeze({ kind: 'selector', contentSelector: '.extractor-root', matched: true })
		});
		const runner = vi.fn<SyncExtractorRunner>(() => selectorRun);

		const routing = routeSyncSourceExtraction(host, runner);

		expect(routing.kind).toBe('selector');
		const sel = routing as Extract<SyncSourceRouting, { kind: 'selector' }>;
		expect(sel.stage).toEqual({ variables: { title: 'Selector Title' }, extractorType: 'selector-site' });
		// Overrides dropped from the base, extractor selector kept, scoring and
		// hidden-element removal disabled; unrelated base keys preserved.
		expect(sel.options.contentSelector).toBe('.extractor-root');
		expect(sel.options.removeLowScoring).toBe(false);
		expect(sel.options.removeHiddenElements).toBe(false);
		expect(sel.options.markdown).toBe('keep-me');
	});

	test('selector-adapt-error: arms the same merge and returns the original error for the owner to rethrow', () => {
		const { host } = recordingHost({});
		const boom = new DOMException('not a valid selector', 'SyntaxError');
		const brokenRun: ExtractorSyncRun = Object.freeze({
			kind: 'selector-adapt-error',
			extractorId: 'broken',
			variables: { title: 'Broken Title' },
			error: boom
		});
		const runner = vi.fn<SyncExtractorRunner>(() => brokenRun);

		const routing = routeSyncSourceExtraction(host, runner);

		expect(routing.kind).toBe('selector-adapt-error');
		const err = routing as Extract<SyncSourceRouting, { kind: 'selector-adapt-error' }>;
		expect(err.stage).toEqual({ variables: { title: 'Broken Title' }, extractorType: 'broken' });
		expect(err.error).toBe(boom);
	});

	test('parameter pass-through: runner receives doc/url/schema/options verbatim', () => {
		const doc = parseDocument('<!doctype html><html><body>x</body></html>', 'https://doc.test/');
		const { host } = recordingHost({
			doc,
			resolvedUrl: 'https://resolved.test/a',
			schemaOrgData: { '@type': 'Article' }
		});
		const runner = vi.fn<SyncExtractorRunner>((): ExtractorSyncRun => ({ kind: 'none' }));

		routeSyncSourceExtraction(host, runner);

		const [docArg, urlArg, schemaArg, optsArg] = runner.mock.calls[0]!;
		expect(docArg).toBe(doc);
		expect(urlArg).toBe('https://resolved.test/a');
		expect(schemaArg).toEqual({ '@type': 'Article' });
		expect(optsArg).toMatchObject({ includeReplies: 'extractors' });
	});

	test('the runtime host path still routes the real registry through the helper (integration smoke)', () => {
		const url = 'https://example.test/no-extractor';
		const runtime = prepareExtractionRuntime(
			parseDocument('<article><h1>T</h1><p>Body text here.</p></article>', url),
			{ url, disableAsyncSources: true }
		);
		const result = runCanonicalAttemptOnRuntime(runtime);
		expect(result.contentHtml).toContain('<article>');
	});
});
