import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SourceExtractorOutput } from '../../src/sources/contracts';

describe('BaseExtractor source-contract dependency narrowing', () => {
	test('_base.ts does not import the legacy extractor types module', () => {
		const source = readFileSync(new URL('../../src/extractors/_base.ts', import.meta.url), 'utf8');
		expect(source).not.toContain('../types/extractors');
		expect(source).not.toMatch(/from\s+'..\/types\/extractors'/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('BaseExtractor.extract() return type satisfies SourceExtractorOutput', async () => {
		const { BaseExtractor } = await import('../../src/extractors/_base');
		class ProbeExtractor extends BaseExtractor {
			canExtract(): boolean {
				return true;
			}

			extract(): SourceExtractorOutput {
				return {
					content: '<p>probe</p>',
					contentHtml: '<p>probe</p>',
					contentSelector: 'body',
					extractedContent: { title: 'Probe' },
					variables: { site: 'probe' }
				};
			}
		}
		const probe = new ProbeExtractor({} as Document, 'https://probe.example/x');
		const output: SourceExtractorOutput = probe.extract();
		expect(output.contentHtml).toBe('<p>probe</p>');
		const asyncOutput: SourceExtractorOutput = await probe.extractAsync();
		expect(asyncOutput.contentHtml).toBe('<p>probe</p>');
	});
});
