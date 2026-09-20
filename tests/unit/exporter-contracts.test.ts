import { describe, expect, test } from 'vitest';
import {
	DEFAULT_EXPORT_OPTIONS,
	createExporterResult,
	createNormalizedHtml,
	type ExporterResult,
	type NormalizedHtml
} from '../../src/exporters/contracts';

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
