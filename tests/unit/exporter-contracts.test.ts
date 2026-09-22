import { describe, expect, test } from 'vitest';
import {
	DEFAULT_EXPORT_OPTIONS,
	DEFAULT_EXPORTER_OPTIONS,
	DEFAULT_COMMON_EXPORT_OPTIONS,
	DEFAULT_MARKDOWN_FORMAT_OPTIONS,
	DEFAULT_PLAIN_FORMAT_OPTIONS,
	createExporterCapabilitySummary,
	createExporterOptions,
	createExportFailure,
	createExportLossy,
	createExportSuccess,
	createExporterResult,
	createNormalizedHtml,
	type ExportOutcome,
	isExportFormat,
	isExportMediaType,
	type ExporterResult,
	type NormalizedHtml
} from '../../src/exporters/contracts';
import * as exporterContracts from '../../src/exporters/contracts';

describe('RFC-2301 Story A exporter contracts', () => {
	test('brands normalized HTML without requiring a Document', () => {
		const normalized: NormalizedHtml = createNormalizedHtml('<article>ready</article>');

		expect(normalized).toBe('<article>ready</article>');
		// Primitive branded strings are immutable by JavaScript semantics.
		expect(Object.isFrozen(normalized)).toBe(true);
	});

	test('provides legacy markdown defaults and immutable exporter results', () => {
		expect(DEFAULT_EXPORT_OPTIONS).toEqual({
		flavor: 'legacy-markdown',
		includeFrontmatter: false
		});
		expect(Object.isFrozen(DEFAULT_EXPORT_OPTIONS)).toBe(true);

		const result: ExporterResult = createExporterResult({
			output: '# ready',
			mediaType: 'text/markdown',
			diagnostics: [{ code: 'UNKNOWN_ELEMENT', count: 1 }]
		});

		expect(result).toEqual({
			output: '# ready',
			mediaType: 'text/markdown',
			diagnostics: [{ code: 'UNKNOWN_ELEMENT', count: 1 }]
		});
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.diagnostics)).toBe(true);
	});

	test('allows empty diagnostics while preserving the result schema', () => {
		const result = createExporterResult({
			output: '',
			mediaType: 'text/markdown'
		});

		expect(result.output).toBe('');
		expect(result.mediaType).toBe('text/markdown');
		expect(result.diagnostics).toEqual([]);
	});
});

describe('RFC-5101 Story A profile exporter contract', () => {
	test('keeps the validated profile brand opaque until Story B', () => {
		expect(exporterContracts).not.toHaveProperty('createValidatedProfile');
		expect(exporterContracts).not.toHaveProperty('validatedProfileBrand');
	});

	test('normalizes options with defaults, copies inputs, and deeply freezes output', () => {
		const input = {
			common: { baseUrl: 'https://example.test/docs/', includeFrontmatter: true as const },
			formats: { markdown: {} }
		};
		const options = createExporterOptions(input);

		expect(options).toEqual({
			common: { baseUrl: 'https://example.test/docs/', includeFrontmatter: true, failurePolicy: 'lossy' },
			formats: {
				markdown: { flavor: 'legacy-markdown' },
				plain: { includeLinkUrls: false },
				html: { mode: 'fragment', includeMetadata: false }
			}
		});
		expect(options).not.toBe(input);
		expect(Object.isFrozen(options)).toBe(true);
		expect(Object.isFrozen(options.common)).toBe(true);
		expect(Object.isFrozen(options.formats)).toBe(true);
		expect(Object.isFrozen(options.formats?.markdown)).toBe(true);
		expect(Object.isFrozen(options.formats?.plain)).toBe(true);
		expect(DEFAULT_PLAIN_FORMAT_OPTIONS.includeLinkUrls).toBe(false);
		expect(Object.isFrozen(DEFAULT_EXPORTER_OPTIONS)).toBe(true);
		expect(Object.isFrozen(DEFAULT_EXPORTER_OPTIONS.common)).toBe(true);
		expect(Object.isFrozen(DEFAULT_EXPORTER_OPTIONS.formats)).toBe(true);
		expect(DEFAULT_COMMON_EXPORT_OPTIONS.failurePolicy).toBe('lossy');
		expect(DEFAULT_MARKDOWN_FORMAT_OPTIONS.flavor).toBe('legacy-markdown');
		expect(DEFAULT_PLAIN_FORMAT_OPTIONS.includeLinkUrls).toBe(false);
	});

	test('guards the closed format and media type sets', () => {
		expect(isExportFormat('markdown')).toBe(true);
		expect(isExportFormat('commonmark')).toBe(true);
		expect(isExportFormat('gfm')).toBe(true);
		expect(isExportFormat('obsidian')).toBe(true);
		expect(isExportFormat('html')).toBe(true);
		expect(isExportFormat('plain')).toBe(true);
		expect(isExportFormat('rtf')).toBe(false);
		expect(isExportFormat(null)).toBe(false);
		expect(isExportMediaType('text/markdown')).toBe(true);
		expect(isExportMediaType('text/html')).toBe(true);
		expect(isExportMediaType('text/plain')).toBe(true);
		expect(isExportMediaType('application/pdf')).toBe(false);
	});

	test('creates frozen success, lossy, and failure outcomes with stable narrowing', () => {
		const capabilities = [
			{ kind: 'text' as const, level: 'exact' as const, count: 1 },
			{ kind: 'paragraph' as const, level: 'approximate' as const, count: 2 }
		];
		const success = createExportSuccess({
			output: '# Ready',
			mediaType: 'text/markdown',
			capabilities,
			diagnostics: [{ code: 'EXPORT_APPROXIMATE', path: '/content' }]
		});
		const lossy = createExportLossy({
			output: 'Ready',
			mediaType: 'text/markdown',
			capabilities,
			degradations: [{ kind: 'paragraph', strategy: 'plain-text', count: 2 }]
		});
		const failure = createExportFailure({
			mediaType: 'text/markdown',
			capabilities,
			diagnostics: [{ code: 'EXPORT_UNSUPPORTED', path: '/content/children/0' }]
		});

		const statuses: string[] = [];
		for (const outcome of [success, lossy, failure] satisfies readonly ExportOutcome[]) {
			statuses.push(outcome.status);
			switch (outcome.status) {
				case 'success':
				case 'lossy':
					expect(outcome.output).toBeTypeOf('string');
					break;
				case 'failure':
					expect('output' in outcome).toBe(false);
					break;
			}
			expect(Object.isFrozen(outcome)).toBe(true);
			expect(Object.isFrozen(outcome.diagnostics)).toBe(true);
			expect(Object.isFrozen(outcome.capabilities)).toBe(true);
			expect(Object.isFrozen(outcome.capabilities.entries)).toBe(true);
		}
		expect(statuses).toEqual(['success', 'lossy', 'failure']);
		expect(lossy.degradations).toEqual([
			{ kind: 'paragraph', strategy: 'plain-text', count: 2 }
		]);
		expect(Object.isFrozen(lossy.degradations)).toBe(true);
	});

	test('sorts capability entries and rejects incomplete outcome data', () => {
		const summary = createExporterCapabilitySummary([
			{ kind: 'text', level: 'exact', count: 1 },
			{ kind: 'paragraph', level: 'unsupported', count: 0 }
		]);
		expect(summary.entries.map(entry => entry.kind)).toEqual(['paragraph', 'text']);
		expect(Object.isFrozen(summary.entries[0])).toBe(true);
		expect(() => createExporterCapabilitySummary([
			{ kind: 'text', level: 'exact', count: 1 },
			{ kind: 'text', level: 'exact', count: 1 }
		])).toThrow(RangeError);
		expect(() => createExporterCapabilitySummary([
			{ kind: 'text', level: 'exact', count: -1 }
		])).toThrow(RangeError);
		expect(() => Reflect.apply(createExporterCapabilitySummary, undefined, [[
			{ kind: 'future', level: 'exact', count: 1 }
		]])).toThrow(RangeError);
		expect(() => Reflect.apply(createExporterCapabilitySummary, undefined, [[
			{ kind: 'text', level: 'future', count: 1 }
		]])).toThrow(RangeError);
		expect(() => createExportLossy({
			output: 'x',
			mediaType: 'text/markdown',
			degradations: []
		})).toThrow(RangeError);
		expect(() => Reflect.apply(createExportLossy, undefined, [{
			output: 'x',
			mediaType: 'text/markdown',
			degradations: [{ kind: 'text', strategy: 'future', count: 1 }]
		}])).toThrow(RangeError);
		expect(() => createExportFailure({
			mediaType: 'text/markdown',
			diagnostics: []
		})).toThrow(RangeError);
		expect(() => createExportSuccess({
			output: 'x',
			// @ts-expect-error Runtime factory also rejects media types outside the closed set.
			mediaType: 'application/pdf'
		})).toThrow(RangeError);
	});
});
