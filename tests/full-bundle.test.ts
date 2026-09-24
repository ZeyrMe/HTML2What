import { describe, test, expect } from 'vitest';
import { read } from '../src/hard-fork/node';
import { exportDocument } from '../src/hard-fork/export';
import { parseDocument } from './helpers';

/**
 * RFC-6201 Story D batch 4 — migrated off `tests/helpers/legacy-defuddle`.
 * The legacy `markdown` / `separateMarkdown` response options map onto the
 * canonical chain: `read` produces the validated profile, `exportDocument`
 * renders it as commonmark (or html for the unchanged-content case).
 */

const URL_ = 'https://example.com/full-bundle';

const simpleHTML = `
<!DOCTYPE html>
<html>
<head><title>Test Page</title></head>
<body>
	<article>
		<h1>Test Article</h1>
		<p>This is a <strong>test</strong> paragraph with some content.</p>
		<p>Another paragraph here.</p>
	</article>
</body>
</html>
`;

describe('Full bundle markdown conversion', () => {
	test('commonmark export converts content to markdown', async () => {
		const readResult = await read(parseDocument(simpleHTML, URL_), { url: URL_ });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;

		const exportResult = exportDocument(readResult.profile, { format: 'commonmark' });
		expect(exportResult.status).toBe('success');
		if (exportResult.status === 'failure') return;

		// Output should be markdown (no HTML tags)
		expect(exportResult.output).not.toContain('<p>');
		expect(exportResult.output).not.toContain('<strong>');
		expect(exportResult.output).toContain('**test**');
	});

	test('html export keeps the content as HTML while commonmark renders markdown', async () => {
		const readResult = await read(parseDocument(simpleHTML, URL_), { url: URL_ });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;

		const htmlResult = exportDocument(readResult.profile, { format: 'html' });
		expect(htmlResult.status).toBe('success');
		if (htmlResult.status === 'failure') return;

		// html output should still be HTML
		expect(htmlResult.output).toContain('<p>');
		expect(htmlResult.output).toContain('<strong>');

		// commonmark output from the same profile should be markdown
		const markdownResult = exportDocument(readResult.profile, { format: 'commonmark' });
		expect(markdownResult.status).toBe('success');
		if (markdownResult.status === 'failure') return;
		expect(markdownResult.output).not.toContain('<p>');
		expect(markdownResult.output).toContain('**test**');
	});
});
