import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	applySchemaOrgFallback,
	type SchemaOrgFallbackHost
} from '../../src/application/schema-org-fallback';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { parseDocument } from '../helpers';

/**
 * RFC-6201 Story B: schema.org fallback as an explicit application recovery
 * helper (src/application/schema-org-fallback.ts).
 *
 * The fallback sequencing moved out of `ExtractionSession` (the implicit
 * `applySchemaOrgFallbackCanonical` method is gone) into a pure function over
 * a minimal explicit host port. These tests lock:
 *
 * - the session no longer defines/owns the fallback method (fail-closed);
 * - the production wiring lives in `src/application/extract.ts`;
 * - the helper's host surface is closed (read working document, run one
 *   canonical attempt against an explicit document, schema HTML sanitization,
 *   log);
 * - the sanitized clone is passed only to the fallback attempt/sanitizer and
 *   never swapped into mutable ExtractionSession state;
 * - the working document identity is unchanged on success and throw paths;
 * - the schema-text path preserves incumbent metadata/observability except
 *   `contentHtml`/`wordCount`;
 * - no `DefuddleResponse` / compatibility alias / new public API is
 *   introduced.
 */

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const read = (p: string): string => readFileSync(`${repoRoot}/${p}`, 'utf8');

const SCHEMA_URL = 'https://example.test/schema-fallback-host';

// Compile-time lock: the host surface is exactly the four explicit ports.
type _HostKeys = keyof SchemaOrgFallbackHost;
const _hostKeys: _HostKeys[] = [
	'getWorkingDocument',
	'runCanonicalAttempt',
	'sanitizeSchemaHtml',
	'log'
];
void _hostKeys;

function incumbentStage(overrides: Partial<CanonicalStageExport> = {}): CanonicalStageExport {
	return {
		contentHtml: '<p>thin</p>',
		metadata: {
			title: 'Incumbent Title',
			description: 'Incumbent description',
			author: 'inc',
			published: '2024-01-01',
			site: 'example.test'
		},
		observability: {
			wordCount: 1,
			parseMs: 3
		},
		...overrides
	} as CanonicalStageExport;
}

interface RecordedCall {
	readonly op: string;
	readonly args: readonly unknown[];
}

/**
 * Fake host recording every port call in order. The current working document
 * is immutable from this helper; fallback work receives a separate document.
 */
function recordingHost(options: {
	liveDoc: Document;
	attemptResult?: CanonicalStageExport;
	attemptError?: Error;
	sanitized?: string;
}): { host: SchemaOrgFallbackHost; calls: RecordedCall[] } {
	const calls: RecordedCall[] = [];
	const host: SchemaOrgFallbackHost = {
		getWorkingDocument: () => {
			calls.push({ op: 'getWorkingDocument', args: [] });
			return options.liveDoc;
		},
		runCanonicalAttempt: (overrideOptions, document) => {
			calls.push({ op: 'runCanonicalAttempt', args: [overrideOptions, document] });
			if (options.attemptError) throw options.attemptError;
			return options.attemptResult ?? incumbentStage();
		},
		sanitizeSchemaHtml: (schemaText, document) => {
			calls.push({ op: 'sanitizeSchemaHtml', args: [schemaText, document] });
			return options.sanitized ?? `<p>${schemaText}</p>`;
		},
		log: (...args) => {
			calls.push({ op: 'log', args });
		}
	};
	return { host, calls };
}

describe('RFC-6201 Story B — schema.org fallback application recovery helper', () => {
	test('fail-closed: the runtime host layer no longer defines applySchemaOrgFallbackCanonical', () => {
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).not.toContain('applySchemaOrgFallbackCanonical');
		expect(hosts).not.toContain('planSchemaOrgFallback');
		expect(hosts).not.toContain('stripUnsafeElements');
	});

	test('fail-closed: helper exists and production wiring lives in the application use case', () => {
		const helper = read('src/application/schema-org-fallback.ts');
		expect(helper).toContain('export function applySchemaOrgFallback');
		expect(helper).toContain('export interface SchemaOrgFallbackHost');
		expect(helper).not.toContain('DefuddleResponse');
		expect(helper).not.toContain('replaceWorkingDocument');
		expect(helper).not.toContain('finally');
		expect(helper).toContain('runCanonicalAttempt(override, safeDoc)');
		expect(helper).not.toContain("from './extraction-session'");
		expect(helper).not.toMatch(/^import .*from '\.\.\/application/m);

		const extract = read('src/application/extract.ts');
		expect(extract).toContain("from './runtime-hosts'");
		const hosts = read('src/application/runtime-hosts.ts');
		expect(hosts).toContain("from './schema-org-fallback'");
		expect(hosts).toContain('applySchemaOrgFallback(');
		expect(hosts).toContain('createSchemaOrgFallbackHost(runtime)');

		// The helper is not part of the public API surface.
		for (const entry of ['src/node.ts', 'src/browser.ts', 'src/api/index.ts', 'src/api/read.ts', 'src/api/contracts.ts']) {
			const source = read(entry);
			expect(source).not.toContain('schema-org-fallback');
			expect(source).not.toContain('applySchemaOrgFallback');
		}
	});

	test('schema-text path: sanitize against a local clone without swapping session state', () => {
		const liveDoc = parseDocument(
			'<!doctype html><html><body><p>unrelated</p></body></html>',
			SCHEMA_URL
		);
		const { host, calls } = recordingHost({ liveDoc });
		const incumbent = incumbentStage();

		const result = applySchemaOrgFallback(host, 'Schema text body words', incumbent);

		// Schema-text result: incumbent fields preserved, only content and the
		// derived word count change.
		expect(result.retryOverride).toBeUndefined();
		expect(result.stage.contentHtml).toBe('<p>Schema text body words</p>');
		expect(result.stage.metadata).toEqual(incumbent.metadata);
		expect(result.stage.observability.parseMs).toBe(incumbent.observability.parseMs);
		expect(result.stage.observability.wordCount).toBe(4);

		// Order: read live doc → log → sanitize against an isolated clone.
		expect(calls.map((c) => c.op)).toEqual([
			'getWorkingDocument',
			'log',
			'sanitizeSchemaHtml'
		]);
		// Sanitization receives a sanitized clone, never the live document.
		const sanitizeCall = calls.find((c) => c.op === 'sanitizeSchemaHtml');
		const sanitizedDoc = sanitizeCall?.args[1] as Document;
		expect(sanitizedDoc).not.toBe(liveDoc);
		expect(sanitizedDoc.body.querySelector('script')).toBeNull();
		expect(host.getWorkingDocument()).toBe(liveDoc);
		// No retry attempt on the schema-text path.
		expect(calls.some((c) => c.op === 'runCanonicalAttempt')).toBe(false);
	});

	test('selector-retry path: retry receives the sanitized clone as explicit attempt input', () => {
		const liveDoc = parseDocument(
			`<!doctype html><html><body>
				<main><article><p>The exact first paragraph phrase of the article lives here fully.</p><p>More text follows the first paragraph to disambiguate.</p></article></main>
			</body></html>`,
			SCHEMA_URL
		);
		const attempt = incumbentStage({ contentHtml: '<p>retried</p>' });
		const { host, calls } = recordingHost({ liveDoc, attemptResult: attempt });

		const schemaText = 'The exact first paragraph phrase of the article lives here fully.';
		const result = applySchemaOrgFallback(host, schemaText, incumbentStage());

		expect(result.stage).toBe(attempt);
		const attemptCall = calls.find((c) => c.op === 'runCanonicalAttempt');
		expect(attemptCall).toBeDefined();
		const override = attemptCall?.args[0] as { contentSelector?: string };
		const retryDocument = attemptCall?.args[1] as Document;
		expect(typeof override.contentSelector).toBe('string');
		expect(override.contentSelector?.length).toBeGreaterThan(0);
		expect(retryDocument).not.toBe(liveDoc);
		expect(retryDocument.body.querySelector('script')).toBeNull();
		expect(host.getWorkingDocument()).toBe(liveDoc);
		// The outcome reports exactly the executed retry override.
		expect(result.retryOverride).toEqual({ contentSelector: override.contentSelector });
		// Sanitization port is not used on the retry path.
		expect(calls.some((c) => c.op === 'sanitizeSchemaHtml')).toBe(false);
		// No session document replacement is needed or permitted.
		expect(calls.some((c) => c.op === 'replaceWorkingDocument')).toBe(false);
	});

	test('a throwing retry attempt leaves the session working document untouched', () => {
		const liveDoc = parseDocument(
			`<!doctype html><html><body><article><p>The exact first paragraph phrase of the article lives here fully.</p><p>More text follows the first paragraph to disambiguate.</p></article></body></html>`,
			SCHEMA_URL
		);
		const boom = new Error('attempt exploded');
		const { host, calls } = recordingHost({ liveDoc, attemptError: boom });

		expect(() =>
			applySchemaOrgFallback(
				host,
				'The exact first paragraph phrase of the article lives here fully.',
				incumbentStage()
			)
		).toThrow(boom);

		expect(calls.some((c) => c.op === 'replaceWorkingDocument')).toBe(false);
		expect(host.getWorkingDocument()).toBe(liveDoc);
	});

	test('the sanitized clone is a clone: the live document body is never mutated', () => {
		const liveDoc = parseDocument(
			'<!doctype html><html><body><p>unrelated</p><script>danger()</script></body></html>',
			SCHEMA_URL
		);
		const { host } = recordingHost({ liveDoc });
		applySchemaOrgFallback(host, 'nothing matches this text', incumbentStage());
		// The live body still carries its script node; only the local clone
		// was sanitized.
		expect(liveDoc.body.querySelectorAll('script').length).toBe(1);
		expect(host.getWorkingDocument()).toBe(liveDoc);
	});
});
