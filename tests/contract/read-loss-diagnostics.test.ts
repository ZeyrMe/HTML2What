import { describe, expect, test, vi } from 'vitest';
import { read } from '../../src/api/node';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { parseDocument } from '../helpers';

describe('bounded content-loss diagnostics', () => {
	test('reports actual adapter fallbacks without quoting source attributes or text', () => {
		const secret = 'private-input-sentinel';
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			`<p>See <sup id="fnref:${secret}">1</sup>.</p>` +
			`<div data-defuddle-math="recovered" data-defuddle-math-format="mathml">&lt;math href="javascript:alert(1)"&gt;${secret}&lt;/math&gt;</div>` +
			'<ol start="-2"><li><input type="checkbox" checked>Task</li><li>Next</li></ol>');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.diagnostics.map(d => d.code)).toEqual(expect.arrayContaining([
			'footnote-definition-missing', 'math-source-fallback', 'list-start-unsupported',
		]));
		expect(JSON.stringify(result.diagnostics)).not.toContain(secret);
		expect(JSON.stringify(result.diagnostics)).not.toContain('javascript:');
		expect(Object.isFrozen(result.diagnostics)).toBe(true);
	});

	test('reports resource truncation and empty semantic output instead of silently dropping conversion issues', () => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'), `<p>${'x'.repeat(1_000_001)}</p>`);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.diagnostics.map(d => d.code)).toContain('resource-text-volume-exceeded');
		const empty = buildValidatedContentProfile(parseDocument('<body></body>'), '<div></div>');
		expect(empty.status).toBe('success');
		if (empty.status === 'success') expect(empty.diagnostics.map(d => d.code)).toContain('empty-semantic-content');
	});

	test('public diagnostics retain task state and leave content identical with the switch off', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		try {
			const html = `<html><body><article><p>${'Article content, with meaningful sentences. '.repeat(30)}</p><ul>` +
				Array.from({ length: 100 }, (_, i) => `<li><input type="checkbox" checked>Task ${i}.</li>`).join('') + '</ul></article></body></html>';
			const options = { url: 'https://example.test/article', rules: [{ id: 'article', match: { requiredSelectors: ['article'] }, content: ['article'] }] };
			const normal = await read(html, options);
			const observed = await read(html, { ...options, diagnostics: true });
			expect(normal.status).toBe('success');
			expect(observed.status).toBe('success');
			if (normal.status !== 'success' || observed.status !== 'success') return;
			expect(normal.diagnostics).toEqual([]);
			expect(observed.profile).toEqual(normal.profile);
			expect(observed.diagnostics.filter(d => d.code === 'task-state-unsupported')).toHaveLength(0);
			expect(JSON.stringify(observed.profile)).toContain('"checked":true');
		} finally {
			log.mockRestore();
		}
	});
});
