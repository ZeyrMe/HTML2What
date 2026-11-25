import { describe, expect, test, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	recoverCanonicalAttemptError,
	type CanonicalErrorRecoveryHost
} from '../../src/application/canonical-error-recovery';
import { prepareExtractionRuntime } from '../../src/application/runtime';
import { runCanonicalAttemptOnRuntime } from '../../src/application/runtime-hosts';
import type { ExtractorStageMerge } from '../../src/stages/canonical-extractor-merge';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { parseDocument } from '../helpers';
import { ExtractorRegistry } from '../../src/extractor-registry';
import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorOutput
} from '../../src/sources/contracts';

class BrokenExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions
	) {}

	canExtract(): boolean {
		return true;
	}

	canExtractAsync(): boolean {
		return false;
	}

	prefersAsync(): boolean {
		return false;
	}

	extract(): SourceExtractorOutput {
		throw new Error('boom');
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

/**
 * RFC-6201: canonical error fallback as an explicit application helper
 * (src/application/canonical-error-recovery.ts).
 *
 * The catch branch of the historical attempt body moved into a
 * pure function over a minimal explicit host port (plus injectable fallback
 * body serializer and word counter). These tests lock:
 *
 * - the runtime host layer no longer inlines the error fallback
 *   (fail-closed);
 * - the helper is session-free and not part of the public API;
 * - the host surface is closed (five explicit ports);
 * - the error is logged with the historical console.error prefix before any
 *   fallback work;
 * - the fallback body is serialized from the working document and the
 *   session base explicit URL (verbatim pass-through);
 * - the error export carries incumbent metadata including the cover, the fallback
 *   word count, and the rounded elapsed attempt time;
 * - an armed extractor stage merges into the error result exactly like the
 *   historical wrapper did; without one the export is returned unmerged;
 * - the runtime host path still recovers real processing errors through
 *   the helper (integration smoke).
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

const HOST_URL = 'https://example.test/canonical-error-recovery';

// Compile-time lock: the host surface is exactly the five explicit ports.
type _HostKeys = keyof CanonicalErrorRecoveryHost;
const _hostKeys: _HostKeys[] = [
	'getWorkingDocument',
	'getExplicitUrl',
	'getMetadata',
	'getExtractorStage',
	'getStartTime'
];
void _hostKeys;

const HOST_METADATA = {
	title: 'Host Title',
	description: 'Host description',
	author: 'host',
	published: '2024-01-01',
	site: 'example.test',
	language: 'en',
	image: 'https://example.test/cover.jpg'
};

function makeHost(overrides: Partial<CanonicalErrorRecoveryHost> = {}): CanonicalErrorRecoveryHost {
	return {
		getWorkingDocument: () => parseDocument('<!doctype html><html><body><p>fallback words</p></body></html>', HOST_URL),
		getExplicitUrl: () => HOST_URL,
		getMetadata: () => HOST_METADATA,
		getExtractorStage: () => undefined,
		getStartTime: () => Date.now() - 10,
		...overrides
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 — canonical error fallback application helper', () => {
	test('fail-closed: the runtime host layer no longer inlines the error fallback', () => {
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).not.toContain('buildErrorCanonicalExport(');
		expect(hosts).not.toContain('serializeFallbackBody');
		expect(hosts).not.toContain("console.error('Defuddle'");
		expect(hosts).not.toMatch(/\bmergeExtractorStageCanonical\(/);
		expect(hosts).toContain('executeCanonicalAttempt(');
		const helper = read('src/application/canonical-attempt-execution.ts');
		expect(helper).toContain('recoverCanonicalAttemptError(');
	});

	test('fail-closed: helper exists, is session-free, and not part of the public API', () => {
		const helper = read('src/application/canonical-error-recovery.ts');
		expect(helper).toContain('export function recoverCanonicalAttemptError');
		expect(helper).toContain('export interface CanonicalErrorRecoveryHost');
		expect(helper).not.toContain('DefuddleResponse');
		expect(helper).not.toContain('ExtractionSession');
		expect(helper).not.toContain("from './extraction-session'");
		expect(helper).not.toContain('runOrchestrator');
		expect(helper).not.toContain('createStagePorts');

		for (const entry of ['src/node.ts', 'src/browser.ts', 'src/api/index.ts', 'src/api/read.ts', 'src/api/contracts.ts']) {
			const source = read(entry);
			expect(source).not.toContain('canonical-error-recovery');
			expect(source).not.toContain('recoverCanonicalAttemptError');
		}
	});

	test('logs a fixed failure message without exposing the raw error before fallback work', () => {
		const error = new Error('https://private.example/?token=secret-value');
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const serialize = vi.fn((_doc: Document, _url: string | undefined) => '<p>fallback words</p>');
		const host = makeHost();

		recoverCanonicalAttemptError(host, error, serialize);

		expect(consoleError).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret-value');
		expect(consoleError).toHaveBeenCalledWith('Error processing document:');
		// Serialization only happens after the log call.
		const logOrder = consoleError.mock.invocationCallOrder[0] ?? 0;
		expect(serialize.mock.invocationCallOrder[0] ?? 0).toBeGreaterThan(logOrder);
	});

	test('parameter pass-through: fallback body serialized from the working document and base explicit URL', () => {
		const doc = parseDocument('<!doctype html><html><body><p>body words here</p></body></html>', HOST_URL);
		const serialize = vi.fn((_doc: Document, _url: string | undefined) => '<p>body words here</p>');
		const host = makeHost({
			getWorkingDocument: () => doc,
			getExplicitUrl: () => 'https://base.test/explicit'
		});

		recoverCanonicalAttemptError(host, new Error('x'), serialize);

		const [docArg, urlArg] = serialize.mock.calls[0]!;
		expect(docArg).toBe(doc);
		expect(urlArg).toBe('https://base.test/explicit');
	});

	test('error export carries incumbent metadata including the cover, word count, and elapsed time', () => {
		const serialize = vi.fn((_doc: Document, _url: string | undefined) => '<p>one two three</p>');
		const countWords = vi.fn(() => 42);
		const start = Date.now() - 7;
		const host = makeHost({ getStartTime: () => start });

		const result = recoverCanonicalAttemptError(host, new Error('x'), serialize, countWords);

		expect(result.contentHtml).toBe('<p>one two three</p>');
		expect(result.metadata).toEqual(HOST_METADATA);
		expect(result.metadata.image).toBe(HOST_METADATA.image);
		expect(result.observability.wordCount).toBe(42);
		expect(countWords).toHaveBeenCalledWith('<p>one two three</p>');
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(5);
		expect(result.observability.parseMs).toBeLessThanOrEqual(Date.now() - start + 1);
	});

	test('armed extractor stage merges into the error result; unmerged otherwise', () => {
		const serialize = vi.fn((_doc: Document, _url: string | undefined) => '<p>fallback words</p>');
		const stage: ExtractorStageMerge = Object.freeze({
			variables: { title: 'Extractor Title', customVar: 'keep' },
			extractorType: 'broken-site'
		});
		const mergedHost = makeHost({ getExtractorStage: () => stage });

		const merged: CanonicalStageExport = recoverCanonicalAttemptError(mergedHost, new Error('x'), serialize);
		// Truthy extractor variables win over incumbent metadata; the fallback
		// body and observability stay untouched by the merge.
		expect(merged.metadata.title).toBe('Extractor Title');
		expect(merged.metadata.author).toBe('host');
		expect((merged as Extract<CanonicalStageExport, { variables?: unknown }>).variables).toEqual({ customVar: 'keep' });
		expect(merged.extractorType).toBe('broken-site');
		expect(merged.contentHtml).toBe('<p>fallback words</p>');
		expect(merged.observability.wordCount).toBeGreaterThan(0);

		const plainHost = makeHost();
		const plain = recoverCanonicalAttemptError(plainHost, new Error('x'), serialize);
		expect(plain.metadata.title).toBe('Host Title');
		expect('extractorType' in plain).toBe(false);
		expect('variables' in plain).toBe(false);
	});

	test('the runtime host path still recovers real processing errors through the helper (integration smoke)', () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		// Force the catch branch: a registered extractor whose extract() throws
		// fails inside the attempt body (same mechanism as the neighboring
		// rfc-6201-canonical-attempt-fallbacks contract tests).
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new BrokenExtractor(doc, url, schemaOrgData, options)
		);
		const runtime = prepareExtractionRuntime(
			parseDocument('<html><body><p>fallback body</p></body></html>', HOST_URL),
			{ url: HOST_URL, disableAsyncSources: true }
		);
		const result = runCanonicalAttemptOnRuntime(runtime);

		expect(consoleError).toHaveBeenCalledWith('Error processing document:');
		expect(result.contentHtml).toContain('fallback body');
		expect(result.observability.wordCount).toBeGreaterThan(0);
	});
});
