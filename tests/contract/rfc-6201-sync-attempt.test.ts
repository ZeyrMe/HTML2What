/** RFC-6201 Story B: synchronous orchestrator attempts expose canonical output. */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';
import { ExtractorRegistry } from '../../src/extractor-registry';
import { BaseExtractor } from '../../src/extractors/_base';
import type { SourceExtractorOutput } from '../../src/sources/contracts';

class CanonicalHtmlExtractor extends BaseExtractor {
	canExtract(): boolean {
		return true;
	}

	extract(): SourceExtractorOutput {
		return {
			content: '',
			contentHtml: '<article><p>Extractor canonical body</p></article>',
			variables: { title: 'Extractor canonical title' },
		};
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
		expect(source).toMatch(/session\.runAttemptCanonical\(/);
		expect(sessionSource).toContain('buildSourceExtractorCanonical');
	});

	test('normal orchestrator output bypasses legacy response assembly', () => {
		const session = new ExtractionSession(
			parseDocument('<article><h1>Title</h1><p>Body text.</p></article>', 'https://example.test/sync'),
			{ url: 'https://example.test/sync', useAsync: false },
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
			{ url: 'https://example.test/extractor', useAsync: false },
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
