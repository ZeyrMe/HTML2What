import { describe, expect, test } from 'vitest';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import { parseDocument } from '../helpers';
import { validateProfile } from '../../src/profile/validation/validated-profile';

describe('list and code semantics survive conversion', () => {
	test('retains an ordered start, paragraphs and relative nested-list indentation', () => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			'<ol start="42"><li><p>First</p><p>Second</p><ul><li>Nested<ul><li>Deep</li></ul></li></ul></li><li>Next</li></ol>');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(exportDocument({ ...result.profile, schemaVersion: { major: 1, minor: 0 } }, { format: 'html' }).status).not.toBe('failure');
		expect(result.profile.content).toMatchObject({ children: [{ kind: 'list', start: 42 }] });
		for (const format of ['commonmark', 'gfm', 'obsidian'] as const) {
			const exported = exportDocument(result.profile, { format });
			expect(exported).toMatchObject({ output: '42. First\n\n    Second\n    - Nested\n      - Deep\n43. Next' });
		}
		expect(exportDocument(result.profile, { format: 'html' })).toMatchObject({ output: expect.stringContaining('<ol start="42">') });
		expect(exportDocument(result.profile, { format: 'plain' })).toMatchObject({ output: expect.stringContaining('42. First') });
		for (const start of [-1, 1.5, 1_000_000_000, '42']) {
			const content = { ...result.profile.content, children: [{ kind: 'list', id: 'n9999', ordered: true, start, items: [] }] };
			expect(validateProfile({ ...result.profile, content }).status).toBe('failure');
		}
	});

	test('preserves code indentation and trailing blank lines through the public reader', async () => {
		const code = '    first line\nsecond line\n\n';
		const result = await read(`<html><body><article><p>${'Article prose, with sufficient content for extraction. '.repeat(12)}</p><pre><code>${code}</code></pre></article></body></html>`, {
			url: 'https://example.test/article',
			rules: [{ id: 'article', match: { requiredSelectors: ['article'] }, content: ['article'] }],
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(JSON.stringify(result.profile.content)).toContain(JSON.stringify(code));
		for (const format of ['commonmark', 'gfm', 'obsidian'] as const) {
			expect(exportDocument(result.profile, { format })).toMatchObject({ output: expect.stringContaining(`\`\`\`\n${code}\`\`\``) });
		}
	});
});
