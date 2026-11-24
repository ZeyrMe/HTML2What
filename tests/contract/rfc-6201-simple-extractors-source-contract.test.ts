import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import type { SourceExtractor, SourceExtractorConstructor } from '../../src/sources/contracts';

/**
 * RFC-6201 incremental migration — bounded source-runtime batch
 * (leetcode / wikipedia / bbcode-data).
 *
 * These three concrete extractors implement the closed `SourceExtractor`
 * contract (src/sources/contracts.ts) directly and must not depend on the
 * deleted legacy `BaseExtractor` base or the legacy `ExtractorOptions`
 * alias; those legacy contracts no longer exist anywhere in production.
 */

const MIGRATED_MODULES = [
	'src/extractors/leetcode.ts',
	'src/extractors/wikipedia.ts',
	'src/extractors/bbcode-data.ts',
] as const;

function emptyDocument(): Document {
	return parseLinkedomHTML('<html><body></body></html>');
}

function loadModule(relative: string): Promise<SourceExtractorConstructor> {
	return import(/* @vite-ignore */ `../../${relative}`).then((module) => {
		const Constructor = Object.values(module)[0] as SourceExtractorConstructor;
		expect(typeof Constructor).toBe('function');
		return Constructor;
	});
}

describe('RFC-6201 simple concrete extractor source contract (batch: leetcode/wikipedia/bbcode-data)', () => {
	test.each(MIGRATED_MODULES)('%s never references the legacy base or legacy option alias', (relative) => {
		const source = readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.?\/(extractors\/)?_base'/);
		expect(source).not.toMatch(/\.\/_base/);
		expect(source).not.toMatch(/BaseExtractor/);
		expect(source).not.toMatch(/\bExtractorOptions\b/);
		expect(source).toContain("from '../sources/contracts'");
	});

	test('the three extractors are structurally source extractors with default async behavior', async () => {
		for (const relative of MIGRATED_MODULES) {
			const Constructor = await loadModule(relative);
			const instance: SourceExtractor = new Constructor(
				emptyDocument(),
				'https://example.com/page',
				undefined,
				{},
			);
			expect(instance.canExtract()).toBe(false);
			expect(instance.canExtractAsync()).toBe(false);
			expect(instance.prefersAsync()).toBe(false);
			expect(instance.constructor.name).toBe(Constructor.name);
			const asyncOutput = await instance.extractAsync();
			expect(typeof asyncOutput.contentHtml).toBe('string');
		}
	});

	test('leetcode probe, selector output and title stripping', async () => {
		const { LeetCodeExtractor } = await import('../../src/extractors/leetcode');
		const Constructor: SourceExtractorConstructor = LeetCodeExtractor;
		const miss = new Constructor(emptyDocument(), 'https://leetcode.com/problems/two-sum/');
		expect(miss.canExtract()).toBe(false);

		const hit = new Constructor(
			parseLinkedomHTML(
				'<html><head><meta property="og:title" content="Two Sum - LeetCode"></head><body><div data-track-load="description_content"></div></body></html>',
			),
			'https://leetcode.com/problems/two-sum/',
		);
		expect(hit.canExtract()).toBe(true);
		const output = hit.extract();
		expect(output.contentHtml).toBe('');
		expect(output.contentSelector).toBe('[data-track-load="description_content"]');
		expect(output.variables).toMatchObject({ title: 'Two Sum', site: 'LeetCode' });
	});

	test('wikipedia probe, selector output and variables', async () => {
		const { WikipediaExtractor } = await import('../../src/extractors/wikipedia');
		const Constructor: SourceExtractorConstructor = WikipediaExtractor;
		const miss = new Constructor(emptyDocument(), 'https://en.wikipedia.org/wiki/HTML');
		expect(miss.canExtract()).toBe(false);

		const hit = new Constructor(
			parseLinkedomHTML(
				'<html><head><meta property="og:title" content="HTML - Wikipedia"></head><body><div id="mw-content-text"></div></body></html>',
			),
			'https://en.wikipedia.org/wiki/HTML',
		);
		expect(hit.canExtract()).toBe(true);
		const output = hit.extract();
		expect(output.contentHtml).toBe('');
		expect(output.contentSelector).toBe('#mw-content-text');
		expect(output.variables).toMatchObject({
			title: 'HTML',
			author: 'Wikipedia',
			site: 'Wikipedia',
		});
	});

	test('bbcode-data probe parses the partner-event config and emits BBCode HTML', async () => {
		const { BbcodeDataExtractor } = await import('../../src/extractors/bbcode-data');
		const Constructor: SourceExtractorConstructor = BbcodeDataExtractor;

		const config = JSON.stringify([
			{
				announcement_body: { body: '[b]Bold[/b] text', headline: 'Event Headline', posttime: 1700000000 },
			},
		]).replace(/'/g, '&#39;');
		const group = JSON.stringify([{ group_name: 'Event Group' }]).replace(/'/g, '&#39;');
		const doc = parseLinkedomHTML(
			`<html><body><div id="application_config" data-partnereventstore='${config}' data-groupvanityinfo='${group}'></div></body></html>`,
		);
		const instance = new Constructor(doc, 'https://steam.example/app/1');
		expect(instance.canExtract()).toBe(true);
		const output = instance.extract();
		expect(output.contentHtml).toContain('<strong>Bold</strong>');
		expect('content' in output).toBe(false);
		expect('extractedContent' in output).toBe(false);
		expect(output.variables).toMatchObject({
			title: 'Event Headline',
			author: 'Event Group',
			published: new Date(1700000000 * 1000).toISOString(),
		});
		// extractAsync delegates to extract
		expect((await instance.extractAsync()).contentHtml).toBe(output.contentHtml);

		const miss = new Constructor(emptyDocument(), 'https://example.com/');
		expect(miss.canExtract()).toBe(false);
		expect(miss.extract()).toEqual({ contentHtml: '' });
	});
});
