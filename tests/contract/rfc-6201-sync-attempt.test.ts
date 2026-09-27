/** RFC-6201 Story B: synchronous orchestrator attempts expose canonical output. */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { ExtractorRegistry } from '../../src/extractor-registry';
import type {
	SourceExtractor,
	SourceExtractorOptions,
	SourceExtractorOutput
} from '../../src/sources/contracts';

// Minimal local structural fixture (RFC-6201 Story D): implements the
// closed `SourceExtractor` structural contract directly — no shared base.
class CanonicalHtmlExtractor implements SourceExtractor {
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
	return {
			contentHtml: '<article><p>Extractor canonical body</p></article>',
			variables: { title: 'Extractor canonical title' },
		};
	}

	async extractAsync(): Promise<SourceExtractorOutput> {
		return this.extract();
	}
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RFC-6201 canonical synchronous attempt', () => {
	test('retry policy does not call the legacy attempt API', () => {
		const source = readFileSync(
			fileURLToPath(new URL('../../src/application/extract.ts', import.meta.url)),
			'utf8',
		);
		const sessionSource = readFileSync(
			fileURLToPath(new URL('../../src/application/extraction-session.ts', import.meta.url)),
			'utf8',
		);
		expect(source).not.toMatch(/session\.runAttempt\(/);
		// RFC-7201 Story B: the production path executes attempts over the
		// explicit runtime record, not the session facade.
		expect(source).not.toContain("from './extraction-session'");
		expect(source).toMatch(/runCanonicalAttemptOnRuntime\(runtime/);
		expect(sessionSource).not.toContain('buildSourceExtractorCanonical');
		// RFC-6201 Story B: the sync extractor routing now lives in the pure
		// canonical attempt helper; the session only delegates to that owner.
		expect(sessionSource).toContain('executeCanonicalAttempt(');
		expect(readFileSync(
			fileURLToPath(new URL('../../src/application/canonical-attempt-execution.ts', import.meta.url)),
			'utf8',
		)).toContain('routeSyncSourceExtraction(');
		expect(readFileSync(
			fileURLToPath(new URL('../../src/application/sync-source-recovery.ts', import.meta.url)),
			'utf8',
		)).toContain('buildCanonicalExtractorOutput');
	});

	test('normal orchestrator output bypasses legacy response assembly', () => {
		const session = new ExtractionSession(
			parseDocument('<article><h1>Title</h1><p>Body text.</p></article>', 'https://example.test/sync'),
			{ url: 'https://example.test/sync', disableAsyncSources: true },
		);
		session.begin();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toContain('<article>');
		expect('content' in result).toBe(false);
		expect('wordCount' in result).toBe(false);
	});

	test('sync HTML extractor output stays canonical before projection', () => {
		vi.spyOn(ExtractorRegistry, 'findExtractor').mockImplementation(
			(doc, url, schemaOrgData, options) => new CanonicalHtmlExtractor(doc, url, schemaOrgData, options),
		);
		const session = new ExtractionSession(
			parseDocument('<html><body><p>source body</p></body></html>', 'https://example.test/extractor'),
			{ url: 'https://example.test/extractor', disableAsyncSources: true },
		);
		session.begin();
		const result = session.runAttemptCanonical();

		expect(isCanonicalStageExport(result)).toBe(true);
		expect(result.contentHtml).toContain('Extractor canonical body');
		expect(result.metadata.title).toBe('Extractor canonical title');
		expect(result.extractorType).toBe('canonicalhtml');
		expect('content' in result).toBe(false);
	});
});
