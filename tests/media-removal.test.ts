import { describe, test, expect } from 'vitest';
import { Defuddle } from './helpers/legacy-defuddle';
import { parseDocument } from './helpers';

/**
 * RFC-6201 Story D batch 4 audit: NOT migrated. The canonical Profile
 * canonicalizer treats `video`/`source` as a transparent passthrough (no
 * inline children survive), so the "media source is preserved" assertion has
 * no faithful `read` -> `exportDocument` equivalent yet. Stays on the legacy
 * helper until the canonical media-preservation contract lands.
 */

describe('Media removal', () => {
	test('preserves video elements that use source children', async () => {
		const html = `<!DOCTYPE html>
<html>
<head><title>Video With Source</title></head>
<body>
<article>
<h1>Video With Source</h1>
<p>This article includes a real video element that uses nested source tags instead of a src attribute on the video element itself.</p>
<video controls poster="https://example.com/poster.jpg">
	<source src="https://example.com/video.mp4" type="video/mp4">
</video>
<p>The video should remain in the extracted HTML because it has a valid media source.</p>
</article>
</body>
</html>`;

		const result = await Defuddle(
			parseDocument(html, 'https://example.com/video-with-source'),
			'https://example.com/video-with-source',
			{ separateMarkdown: true }
		);

		expect(result.content).toContain('<video');
		expect(result.content).toContain('<source');
		expect(result.content).toContain('https://example.com/video.mp4');
	});
});
