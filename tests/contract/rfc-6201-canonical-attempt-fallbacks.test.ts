/**
 * RFC-6201 Story C: canonical attempt error/fallback isolation.
 *
 * The canonical attempt path (`runAttemptCanonical`) must return a
 * `CanonicalStageExport` even for empty/broken documents and processing
 * errors, without assembling a legacy `DefuddleResponse` first and
 * projecting it through `projectLegacyResponseToCanonicalStage`.
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { BaseExtractor } from '../../src/extractors/_base';
import type { ExtractorResult } from '../../src/types/extractors';

class BrokenExtractor extends BaseExtractor {
	canExtract(): boolean {
		return true;
	}
	extract(): ExtractorResult {
		throw new Error('boom');
	}
}

const sessionSourcePath = fileURLToPath(
	new URL('../../src/application/extraction-session.ts', import.meta.url),
);

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 Story C: canonical attempt fallback isolation', () => {
	test('empty document returns a canonical export directly', () => {
		const session = new ExtractionSession(parseDocument('<html><body></body></html>', 'https://example.test/empty'), {
			url: 'https://example.test/empty',
			useAsync: false,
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
			{ url: 'https://example.test/error', useAsync: false },
		);
		session.begin();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toContain('fallback body');
		expect(result.observability.wordCount).toBeGreaterThan(0);
		expect(result.observability.parseMs).toBeGreaterThanOrEqual(0);
		expect('content' in result).toBe(false);
	});

	test('legacy facade attempt still works for the same error path', () => {
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new BrokenExtractor(doc, url, schemaOrgData, options),
		);
		const session = new ExtractionSession(
			parseDocument('<html><body><p>legacy body</p></body></html>', 'https://example.test/legacy-error'),
			{ url: 'https://example.test/legacy-error', useAsync: false },
		);
		session.begin();
		const result = session.runAttempt();

		expect(isCanonicalStageExport(result)).toBe(false);
		expect(result.content).toContain('legacy body');
	});

	test('canonical branch no longer calls the legacy projection', () => {
		const source = readFileSync(sessionSourcePath, 'utf8');
		expect(source).toContain('buildEmptyDocumentCanonicalExport');
		expect(source).toContain('buildErrorCanonicalExport');
		// The empty-document and error branches are fully decoupled from the
		// legacy response projection.
		expect(source).not.toContain('projectLegacyResponseToCanonicalStage(emptyResult)');
		expect(source).not.toContain('projectLegacyResponseToCanonicalStage(errorResult)');
		// runAttemptCanonical itself fails closed instead of projecting.
		const methodStart = source.indexOf('\trunAttemptCanonical(');
		const methodSource = source.slice(methodStart, methodStart + 900);
		expect(methodSource).not.toContain('projectLegacyResponseToCanonicalStage');
	});
});
