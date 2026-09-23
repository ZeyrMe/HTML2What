/** RFC-6201 Story B: async extractor output enters the canonical stage boundary. */

import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { ExtractionSession } from '../../src/application/extraction-session';
import type { ExtractorRunner } from '../../src/sources/extractor-runtime';
import { isCanonicalStageExport } from '../../src/application/contracts/canonical-extraction';

describe('RFC-6201 canonical async extractor stage', () => {
	test('does not assemble a DefuddleResponse for async extractor output', async () => {
		const session = new ExtractionSession(
			parseDocument('<html><head><title>Page</title></head><body></body></html>', 'https://example.test/page'),
			{ url: 'https://example.test/page' },
		);
		const runner: ExtractorRunner = async () => ({
			extractorId: 'example',
			contentHtml: '<article><h1>Extracted</h1><p>Body</p></article>',
			variables: {
				title: 'Extractor title',
				customValue: 'kept',
			},
		});

		const stage = await session.tryAsyncSourceExtractorCanonical(runner);
		expect(stage).not.toBeNull();
		if (!stage) return;
		expect(isCanonicalStageExport(stage)).toBe(true);
		expect(stage.contentHtml).toContain('<article>');
		expect(stage.metadata.title).toBe('Extractor title');
		expect(stage.extractorType).toBe('example');
		expect(stage.variables).toEqual({ customValue: 'kept' });
		expect('content' in stage).toBe(false);
		expect('wordCount' in stage).toBe(false);
	});
});
