/**
 * RFC-6201 Story D: canonical attempt error/fallback isolation.
 *
 * The canonical attempt path (`runAttemptCanonical`) must return a
 * `CanonicalStageExport` even for empty/broken documents and processing
 * errors. The session and application boundary no longer expose legacy
 * `DefuddleResponse` assembly or projection.
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { createApplicationExtraction } from '../../src/application/extract';
import { ExtractorRegistry } from '../../src/extractor-registry';
import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorOutput
} from '../../src/sources/contracts';

// Minimal local structural fixture (RFC-6201 Story D): implements the
// closed `SourceExtractor` structural contract directly — no shared base.
class BrokenExtractor implements SourceExtractor {
	constructor(
		_document: Document,
		_url: string,
		_schemaOrgData?: unknown,
		_options?: SourceExtractorOptions,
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

const sessionSourcePath = fileURLToPath(
	new URL('../../src/application/extraction-session.ts', import.meta.url),
);

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 Story D: canonical attempt fallback isolation', () => {
	test('empty document returns a canonical export directly', () => {
		const session = new ExtractionSession(parseDocument('<html><body></body></html>', 'https://example.test/empty'), {
			url: 'https://example.test/empty',
			disableAsyncSources: true,
		});
		session.begin();
		// Simulate a broken working document (the guard is defensive after begin()).
		session.doc.documentElement?.remove();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toBe('');
		expect(result.metadata).toEqual({
			title: '',
			description: '',
			author: '',
			published: '',
			site: '',
			language: '',
		});
		expect(result.observability.wordCount).toBe(0);
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(0);
		expect('content' in result).toBe(false);
		expect('wordCount' in result).toBe(false);
	});

	test('processing error returns a canonical export directly', () => {
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new BrokenExtractor(doc, url, schemaOrgData, options),
		);
		const session = new ExtractionSession(
			parseDocument('<html><body><p>fallback body</p></body></html>', 'https://example.test/error'),
			{ url: 'https://example.test/error', disableAsyncSources: true },
		);
		session.begin();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toContain('fallback body');
		expect(result.observability.wordCount).toBeGreaterThan(0);
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(0);
		expect('content' in result).toBe(false);
	});

	test('the application boundary still extracts content on the same error path', async () => {
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new BrokenExtractor(doc, url, schemaOrgData, options),
		);
		// RFC-6201 Story D batch 4: the canonical-only application boundary
		// replaces the legacy facade; no DefuddleResponse is projected here.
		const extraction = createApplicationExtraction({
			document: parseDocument('<html><body><p>legacy body</p></body></html>', 'https://example.test/legacy-error'),
			url: 'https://example.test/legacy-error',
			options: { disableAsyncSources: true },
		});
		const result = await extraction.extractCanonicalAsync();

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.contentHtml).toContain('legacy body');
	});

	test('the session is canonical-only with no legacy projection surface', () => {
		const source = readFileSync(sessionSourcePath, 'utf8');
		const attemptSource = readFileSync(
			fileURLToPath(new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url)),
			'utf8',
		);
		expect(source).toContain('buildEmptyDocumentCanonicalExport');
		// RFC-6201: the error fallback moved into the application helper; the
		// session only adapts the host and delegates the attempt.
		expect(source).toContain('executeCanonicalAttempt(');
		expect(attemptSource).toContain('recoverCanonicalAttemptError(');
		expect(source).not.toContain('buildErrorCanonicalExport');
		expect(source).not.toContain('serializeFallbackBody');
		expect(source).not.toContain('countHtmlWords(');
		// The session no longer assembles or projects legacy responses.
		expect(source).not.toMatch(/\brunAttempt\(/);
		expect(source).not.toContain('projectCanonicalStageToLegacy');
		expect(source).not.toContain('projectLegacyResponseToCanonicalStage');
		expect(source).not.toContain('withExtractorStageMetadata');
		expect(source).not.toContain('buildSourceExtractorResponse');
		// The application boundary is canonical-only.
		const extractSource = readFileSync(
			fileURLToPath(new URL('../../src/application/extract.ts', import.meta.url)),
			'utf8',
		);
		expect(extractSource).not.toContain('projectCanonicalStageToLegacy');
		// RFC-7201 Story B: the boundary executes attempts over the explicit
		// runtime record; the session facade is no longer on the production path.
		expect(extractSource).not.toContain("from './extraction-session'");
		expect(extractSource).toMatch(/runCanonicalAttemptOnRuntime\(runtime/);
	});
});
