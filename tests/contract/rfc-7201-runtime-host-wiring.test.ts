import { describe, expect, test } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument } from '../helpers';
import {
	createExtractionRuntimeBase,
	prepareExtractionRuntime,
	type ExtractionRuntime
} from '../../src/application/runtime';
import { createApplicationExtraction } from '../../src/application/extract';
import {
	createAsyncSourceRecoveryHost,
	createAttemptExecutionHost,
	createCanonicalAttemptPolicyHost,
	createSchemaOrgFallbackHost,
	getRuntimeMetaTags,
	getRuntimeMetadata,
	getRuntimeSchemaOrgData,
	runCanonicalAttemptOnRuntime
} from '../../src/application/runtime-hosts';
import {
	runCanonicalAttemptPolicy,
	type CanonicalAttempt
} from '../../src/application/canonical-attempt-policy';
import { ATTEMPT_POLICY_RULES } from '../../src/core/pipeline/attempt-policy';
import type { AttemptSummary } from '../../src/application/contracts/extraction';
import type { MetaTagItem } from '../../src/types';
import type { MobileStyleChange } from '../../src/core/input/prepare/mobile-styles';

/**
 * RFC-7201 Story B — production host wiring over the explicit runtime
 * record.
 *
 * The four production host surfaces in
 * `src/application/runtime-hosts.ts` (schema fallback, async source
 * recovery, canonical attempt policy, canonical attempt execution) are
 * plain functions of an explicit `ExtractionRuntime`; RFC-7201 Story C
 * deleted the extraction-session shell, leaving the runtime record plus
 * these explicit host functions as the only production path. These
 * tests lock:
 *
 * - the host factories read live runtime state (working document, resolved
 *   URL, caches, debug flag) and never mutate `runtime.doc` by assignment;
 * - the lazy cross-attempt caches (schema.org with its extracted-flag
 *   semantics, meta tags, metadata) extract at most once per runtime and in
 *   the historical order;
 * - the frozen AttemptPolicy retry fact matrix executes unchanged through
 *   the production policy host over the runtime record;
 * - the production entry (`createApplicationExtraction`) drives the same
 *   runtime record end-to-end.
 */

const HOST_URL = 'https://example.test/rfc-7201-runtime-hosts';

function thinDocument(): Document {
	return parseDocument(
		'<html><head><title>Thin</title></head><body>' +
			'<div><p>' + 'word '.repeat(12) + '</p></div>' +
			'<div hidden>' + 'hidden '.repeat(60) + '</div>' +
			'</body></html>',
		HOST_URL
	);
}

describe('RFC-7201 Story B: host factories take the explicit runtime record', () => {
	test('schema fallback host reads live runtime working document and options', () => {
		const runtime = prepareExtractionRuntime(thinDocument(), { debug: false });
		const host = createSchemaOrgFallbackHost(runtime);
		expect(host.getWorkingDocument()).toBe(runtime.doc);

		// The host reflects a re-prepared working document (identity changes,
		// never mutated in place by the host).
		const before = runtime.doc;
		runtime.doc.body?.setAttribute('data-probe', 'x');
		expect(host.getWorkingDocument()).toBe(before);
	});

	test('async source recovery host resolves URLs and caches from the runtime record', () => {
		const runtime = prepareExtractionRuntime(thinDocument(), { debug: true });
		const host = createAsyncSourceRecoveryHost(runtime);
		expect(host.getWorkingDocument()).toBe(runtime.doc);
		expect(host.getExplicitUrl()).toBe(HOST_URL);
		expect(host.getResolvedUrl()).toBe(HOST_URL);
		expect(host.isDebug()).toBe(true);
		expect(host.getSourceExtractorOptions()).toEqual({
			includeReplies: 'extractors',
			language: undefined,
			fetch: undefined
		});
		// Schema.org data flows through the runtime lazy cache.
		expect(host.getSchemaOrgData()).toBe(runtime.schemaOrgData);
		expect(runtime.schemaOrgExtracted).toBe(true);
	});

	test('async source recovery host falls back to the document URL when options.url is empty', () => {
		const runtime = createExtractionRuntimeBase(thinDocument(), { url: '' });
		expect(runtime.options.url || runtime.doc.URL).toBe(runtime.doc.URL);
		const host = createAsyncSourceRecoveryHost(runtime);
		// options.url is the context-resolved URL (document URL here).
		expect(host.getExplicitUrl()).toBe(HOST_URL);
	});

	test('attempt execution host exposes exactly the runtime caches, not the record itself', () => {
		const runtime = prepareExtractionRuntime(thinDocument());
		const host = createAttemptExecutionHost(runtime);

		// Never-extracted schema.org reads as undefined and stays unextracted.
		expect(host.getCachedSchemaOrgData()).toBeUndefined();
		expect(runtime.schemaOrgExtracted).toBe(false);

		// Caching writes land on the shared runtime record (single cache state).
		const sentinel: unknown = { sentinel: true };
		host.cacheSchemaOrgData(sentinel);
		expect(runtime.schemaOrgData).toBe(sentinel);
		expect(runtime.schemaOrgExtracted).toBe(true);
		expect(host.getCachedSchemaOrgData()).toBe(sentinel);

		const tags: MetaTagItem[] = [];
		host.cacheMetaTags(tags);
		expect(runtime.metaTags).toBe(tags);
		const metadata = {} as never;
		host.cacheMetadata(metadata);
		expect(runtime.metadata).toBe(metadata);
		const styles: MobileStyleChange[] = [];
		host.cacheMobileStyles(styles);
		expect(runtime.mobileStyles).toBe(styles);
		const images = new Set<string>();
		host.cacheSmallImages(images);
		expect(runtime.smallImages).toBe(images);

		// Live getters over the runtime record.
		expect(host.getWorkingDocument()).toBe(runtime.doc);
		expect(host.getSourceDocument()).toBe(runtime.sourceDoc);
		expect(host.getContext()).toBe(runtime.context);
		expect(host.getBaseOptions()).toBe(runtime.options);
		expect(host.isDebug()).toBe(runtime.debug);
		expect(host.getEntryCloneMs()).toBe(runtime.entryCloneMs);
	});

	test('explicit attempt document is a closed-over input; runtime.doc is never reassigned', () => {
		const runtime = prepareExtractionRuntime(thinDocument());
		const workingBefore = runtime.doc;
		const host = createAttemptExecutionHost(runtime, runtime.sourceDoc);
		expect(host.getWorkingDocument()).toBe(runtime.sourceDoc);
		expect(runtime.doc).toBe(workingBefore);
	});

	test('canonical attempt execution over the runtime record is canonical-only and empty-document guarded', () => {
		const runtime = prepareExtractionRuntime(thinDocument());
		const stage = runCanonicalAttemptOnRuntime(runtime);
		expect(typeof stage.contentHtml).toBe('string');

		// No documentElement: the fail-closed empty-document guard branch.
		const emptyDocumentStub: unknown = {
			URL: HOST_URL,
			cloneNode: (): never => { throw new Error('unused'); }
		};
		const empty = createExtractionRuntimeBase(emptyDocumentStub as Document);
		const emptyStage = runCanonicalAttemptOnRuntime(empty);
		expect(emptyStage.contentHtml).toBe('');
		expect(emptyStage.observability.wordCount).toBe(0);
	});
});

describe('RFC-7201 Story B: lazy cache hit order over the runtime record', () => {
	test('schema.org data extracts at most once; cached miss stays distinct from never-extracted', () => {
		const runtime = prepareExtractionRuntime(
			parseDocument(
				'<html><head>' +
					'<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"h"}</script>' +
					'</head><body><p>body</p></body></html>',
				HOST_URL
			)
		);
		const first = getRuntimeSchemaOrgData(runtime);
		expect(runtime.schemaOrgExtracted).toBe(true);
		// Second read hits the cache: identical reference, no re-extraction.
		expect(getRuntimeSchemaOrgData(runtime)).toBe(first);
		expect(runtime.schemaOrgData).toBe(first);

		// A pre-seeded cache (e.g. from an attempt execution) is returned
		// verbatim without re-extraction.
		const seeded = prepareExtractionRuntime(thinDocument());
		const host = createAttemptExecutionHost(seeded);
		host.cacheSchemaOrgData(undefined);
		expect(getRuntimeSchemaOrgData(seeded)).toBeUndefined();
		// Extracted-but-undefined still counts as extracted (flag semantics).
		expect(seeded.schemaOrgExtracted).toBe(true);
	});

	test('meta tags and metadata cache after the first call; metadata pulls schema.org and meta tags first', () => {
		const runtime = prepareExtractionRuntime(thinDocument());
		const tags = getRuntimeMetaTags(runtime);
		expect(getRuntimeMetaTags(runtime)).toBe(tags);
		expect(runtime.metaTags).toBe(tags);

		// Metadata extraction consumes (and populates) the schema.org and
		// meta-tag caches before its own cache is written.
		expect(runtime.metadata).toBeUndefined();
		const metadata = getRuntimeMetadata(runtime);
		expect(getRuntimeMetadata(runtime)).toBe(metadata);
		expect(runtime.metadata).toBe(metadata);
		expect(runtime.schemaOrgExtracted).toBe(true);
		expect(runtime.metaTags).toBeDefined();

		// Fresh runtime: metadata is the only lazy entry that seeds the others.
		const fresh = prepareExtractionRuntime(thinDocument());
		getRuntimeMetadata(fresh);
		expect(fresh.schemaOrgExtracted).toBe(true);
		expect(fresh.metaTags).toBeDefined();
		expect(fresh.metadata).toBeDefined();
	});
});

describe('RFC-7201 Story B: frozen AttemptPolicy fact matrix over the production policy host', () => {
	test('triggered retries follow the frozen rule order and frozen overrides', () => {
		const runtime = prepareExtractionRuntime(thinDocument(), { debug: false });
		const attempts: AttemptSummary[] = [];
		const initial: CanonicalAttempt = {
			stage: runCanonicalAttemptOnRuntime(runtime),
			schemaOrgData: getRuntimeSchemaOrgData(runtime)
		};
		const result = runCanonicalAttemptPolicy(
			createCanonicalAttemptPolicyHost(runtime, () => {}),
			initial,
			attempts
		);

		// Every triggered attempt corresponds to a frozen rule, evaluated in
		// the frozen order, with the frozen override (plus the
		// executor-resolved contentSelector for hidden-selector).
		const order: string[] = ATTEMPT_POLICY_RULES.map((r) => r.id);
		let lastIndex = -1;
		for (const attempt of attempts) {
			const ruleIndex = order.indexOf(attempt.rule);
			expect(ruleIndex).toBeGreaterThanOrEqual(0);
			expect(ruleIndex).toBeGreaterThan(lastIndex);
			lastIndex = ruleIndex;
			const rule = ATTEMPT_POLICY_RULES[ruleIndex]!;
			if (attempt.rule === 'hidden-selector') {
				expect(attempt.override).toMatchObject(rule.override);
			} else {
				expect(attempt.override).toEqual(rule.override);
			}
			// Trigger fact: the incumbent word count sat below the frozen
			// threshold when the rule fired. (hidden-selector is the one
			// structural nuance: its incumbent is the stage as updated by the
			// hidden retry, which may already sit above the shared sub-50 gate.)
			if (rule.triggerMaxWordCount !== null && attempt.rule !== 'hidden-selector') {
				expect(attempt.incumbentWordCount).toBeLessThan(rule.triggerMaxWordCount);
			}
			expect(typeof attempt.attemptWordCount).toBe('number');
			expect(typeof attempt.accepted).toBe('boolean');
		}
		// The thin fixture must actually trigger retries (the matrix runs).
		expect(attempts.length).toBeGreaterThan(0);
		expect(result.stage).toBeDefined();

		// The policy host never swapped the runtime working document.
		expect(runtime.sourceDoc.documentElement?.outerHTML).toContain('hidden ');
	});

	test('healthy incumbent (≥200 words) triggers no retries through the production host', () => {
		const doc = parseDocument(
			'<html><body><main><p>' + 'word '.repeat(300) + '</p></main></body></html>',
			HOST_URL
		);
		const runtime = prepareExtractionRuntime(doc);
		const attempts: AttemptSummary[] = [];
		const initial: CanonicalAttempt = {
			stage: runCanonicalAttemptOnRuntime(runtime),
			schemaOrgData: getRuntimeSchemaOrgData(runtime)
		};
		const result = runCanonicalAttemptPolicy(
			createCanonicalAttemptPolicyHost(runtime, () => {}),
			initial,
			attempts
		);
		expect(attempts).toHaveLength(0);
		expect(result.stage.observability.wordCount).toBeGreaterThanOrEqual(200);
	});

	test('abort boundary of the production policy host throws before a triggered attempt', () => {
		const runtime = prepareExtractionRuntime(thinDocument());
		const initial: CanonicalAttempt = {
			stage: runCanonicalAttemptOnRuntime(runtime),
			schemaOrgData: getRuntimeSchemaOrgData(runtime)
		};
		const boundaries: string[] = [];
		const host = createCanonicalAttemptPolicyHost(runtime, (boundary) => {
			boundaries.push(boundary);
			throw new Error(`abort ${boundary}`);
		});
		expect(() =>
			runCanonicalAttemptPolicy(host, initial, [])
		).toThrow(/abort before attempt 'partial-selector'/);
		expect(boundaries).toEqual([`before attempt 'partial-selector'`]);
	});
});

describe('RFC-7201 Story B: production entry drives the runtime record end-to-end', () => {
	test('createApplicationExtraction extracts canonically without mutating the source document', async () => {
		const source = thinDocument();
		const before = source.documentElement!.outerHTML;
		const extraction = createApplicationExtraction({
			document: source,
			options: {},
			url: HOST_URL
		});
		expect(extraction.effectiveUrl).toBe(HOST_URL);
		const result = await extraction.extractCanonicalAsync();
		if (result.status !== 'success') {
			throw new Error(`unexpected failure: ${result.code}`);
		}
		expect(result.metadata.title).toBe('Thin');
		expect(result.contentHtml.length).toBeGreaterThan(0);
		// Ownership: the caller's document is read-only.
		expect(source.documentElement!.outerHTML).toBe(before);
	});

	test('abort before any work maps to the canonical aborted failure member', async () => {
		const controller = new AbortController();
		controller.abort();
		const extraction = createApplicationExtraction({
			document: thinDocument(),
			options: {},
			url: HOST_URL,
			signal: controller.signal
		});
		const result = await extraction.extractCanonicalAsync();
		expect(result).toMatchObject({
			status: 'failure',
			code: 'aborted'
		});
	});
});

describe('RFC-7201 Story C: the extraction-session runtime shell is retired', () => {
	const srcRoot = join(__dirname, '../../src');

	function listProductionFiles(dir: string): string[] {
		const out: string[] = [];
		for (const entry of readdirSync(dir)) {
			const full = join(dir, entry);
			if (statSync(full).isDirectory()) {
				out.push(...listProductionFiles(full));
			} else if (/\.ts$/.test(entry)) {
				out.push(full);
			}
		}
		return out;
	}

	test('fail-closed: src/application/extraction-session.ts is deleted', () => {
		expect(existsSync(join(srcRoot, 'application/extraction-session.ts'))).toBe(false);
	});

	test('fail-closed: production src has zero ExtractionSession / extraction-session references', () => {
		const violations: string[] = [];
		for (const file of listProductionFiles(srcRoot)) {
			const source = readFileSync(file, 'utf8');
			if (source.includes('ExtractionSession')) {
				violations.push(`${file}: ExtractionSession`);
			}
		}
		// The module path may only appear in historical "retired/deleted by
		// RFC-7201 Story C" provenance comments, never as an import.
		for (const file of listProductionFiles(srcRoot)) {
			const source = readFileSync(file, 'utf8');
			if (/from ['"][^'"]*extraction-session['"]/.test(source)) {
				violations.push(`${file}: extraction-session import`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('fail-closed: no compat alias, dual path, or rollback flag replaces the shell', () => {
		const extract = readFileSync(join(srcRoot, 'application/extract.ts'), 'utf8');
		const hosts = readFileSync(join(srcRoot, 'application/runtime-hosts.ts'), 'utf8');
		const runtime = readFileSync(join(srcRoot, 'application/runtime.ts'), 'utf8');
		for (const source of [extract, hosts, runtime]) {
			expect(source).not.toMatch(/compat|legacyResponse|rollback|ExtractionSession/i);
			expect(source).not.toContain('class ');
		}
		// The runtime record + explicit host functions are the only production path.
		expect(extract).toContain("from './runtime'");
		expect(extract).toContain("from './runtime-hosts'");
	});
});
