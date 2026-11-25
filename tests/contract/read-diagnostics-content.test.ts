import { describe, expect, test, vi } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import { EXPORT_FORMATS } from '../../src/api/contracts';

describe('read diagnostics are observational', () => {
	test('preserves the same Profile and all exports while still reporting applied rules', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			const html = '<html><head><title>Diagnostics</title></head><body><article>' +
				`<p>${'Article prose, with sufficient content for extraction. '.repeat(12)}</p>` +
				'<div class="wrapper" data-page="x"><p>Foo<span> </span>Bar</p><p></p></div>' +
				'</article></body></html>';
			const options = {
				url: 'https://example.test/article',
				rules: [{ id: 'diagnostics-article', match: { requiredSelectors: ['article'] }, content: ['article'] }],
			};
			const normal = await read(html, options);
			const observed = await read(html, { ...options, diagnostics: true });
			expect(normal.status).toBe('success');
			expect(observed.status).toBe('success');
			if (normal.status !== 'success' || observed.status !== 'success') return;
			expect(observed.profile).toEqual(normal.profile);
			expect(normal.diagnostics).toEqual([]);
			expect(observed.diagnostics).toContainEqual(expect.objectContaining({ code: 'rule-applied' }));
			for (const format of EXPORT_FORMATS) {
				expect(exportDocument(observed.profile, { format })).toEqual(exportDocument(normal.profile, { format }));
			}
			expect(exportDocument(normal.profile, { format: 'plain' })).toMatchObject({ output: expect.stringContaining('Foo Bar') });
		} finally {
			log.mockRestore();
		}
	});
});
