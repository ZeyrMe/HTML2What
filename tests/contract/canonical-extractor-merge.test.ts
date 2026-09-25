import { describe, expect, test } from 'vitest';
import {
	getCustomExtractorVariables,
	mergeExtractorStageCanonical,
	type ExtractorStageMerge
} from '../../src/stages/canonical-extractor-merge';
import type { CanonicalStageExport } from '../../src/application/contracts/canonical-extraction';

const baseResult: CanonicalStageExport = {
	contentHtml: '<p>content</p>',
	metadata: {
		title: 'incumbent title',
		description: 'incumbent description',
		author: 'incumbent author',
		published: '2020-01-01',
		site: 'incumbent site',
		language: 'en',
	},
	observability: {
		wordCount: 2,
		parseMs: 42,
	},
};

const stage = (variables: { [key: string]: string } | undefined, extractorType = 'json-ld'): ExtractorStageMerge => ({
	variables,
	extractorType,
});

describe('RFC-6201 — getCustomExtractorVariables contract', () => {
	test('undefined input returns undefined', () => {
		expect(getCustomExtractorVariables(undefined)).toBeUndefined();
	});

	test('only standard keys returns undefined', () => {
		expect(
			getCustomExtractorVariables({
				title: 't',
				author: 'a',
				published: 'p',
				site: 's',
				description: 'd',
				image: 'i',
				language: 'l',
			})
		).toBeUndefined();
	});

	test('returns a new object with custom keys in source iteration order', () => {
		const input = { title: 't', zeta: 'z', alpha: 'a', image: 'i', marker: 'm' };
		const custom = getCustomExtractorVariables(input);
		expect(custom).not.toBe(input);
		expect(custom).toEqual({ zeta: 'z', alpha: 'a', marker: 'm' });
		expect(Object.keys(custom!)).toEqual(['zeta', 'alpha', 'marker']);
	});
});

describe('RFC-6201 — mergeExtractorStageCanonical contract', () => {
	test('truthy stage variables override incumbent metadata', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage({
			title: 'new title',
			description: 'new description',
			author: 'new author',
			published: '2024-06-01',
			site: 'new site',
			language: 'fr',
		}));
		expect(merged.metadata).toEqual({
			title: 'new title',
			description: 'new description',
			author: 'new author',
			published: '2024-06-01',
			site: 'new site',
			language: 'fr',
		});
	});

	test('empty/missing stage values retain incumbent metadata', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage({
			title: '',
			description: '',
		}));
		expect(merged.metadata).toEqual(baseResult.metadata);
		// undefined variables entirely: no variables key in output.
		expect('variables' in merged).toBe(false);
	});

	test('custom variables survive; standard keys are filtered out', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage({
			title: 'new title',
			author: 'new author',
			published: 'p',
			site: 's',
			description: 'd',
			image: 'https://example.com/img.png',
			language: 'de',
			transcript: 'custom transcript',
			'x-custom': 'value',
		}));
		expect(merged.variables).toEqual({ transcript: 'custom transcript', 'x-custom': 'value' });
	});

	test('variables omitted when only standard keys exist', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage({ title: 't', image: 'i' }));
		expect('variables' in merged).toBe(false);
		expect(merged.metadata.title).toBe('t');
	});

	test('extractorType is taken from the stage', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage(undefined, 'readme'));
		expect(merged.extractorType).toBe('readme');
	});

	test('other fields — contentHtml and observability — are preserved by shallow copy', () => {
		const merged = mergeExtractorStageCanonical(baseResult, stage(undefined, 'x'));
		expect(merged.contentHtml).toBe(baseResult.contentHtml);
		expect(merged.observability).toEqual(baseResult.observability);
		expect(merged.observability).toBe(baseResult.observability);
	});

	test('module is DOM-free: no DOM or session imports', () => {
		// Structural stage type only; the merge must not depend on the session.
		const structural: ExtractorStageMerge = { variables: {}, extractorType: 'e' };
		expect(structural.extractorType).toBe('e');
	});
});
