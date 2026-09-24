import { describe, test, expect } from 'vitest';
import { read } from '../src/hard-fork/node';
import { exportDocument } from '../src/hard-fork/export';
import { parseDocument } from './helpers';

/**
 * RFC-6201 canonical media contract: video/source evidence is represented by
 * a closed Profile media node and rendered only through exporters.
 */

describe('Media removal', () => {
	test('preserves video elements that use source children', async () => {
		const html = `<!DOCTYPE html>
<html>
<head><title>Video With Source</title></head>
<body>
<article>
<h1>Video With Source</h1>
<p>This article includes a real video element that uses nested source tags instead of a src attribute on the video element itself. The surrounding prose is intentionally substantial so the player is part of the article body rather than a short pre-content widget.</p>
<video controls poster="https://example.com/poster.jpg">
	<source src="https://example.com/video.mp4" type="video/mp4">
</video>
<p>The video should remain in the extracted HTML because it has a valid media source.</p>
</article>
</body>
</html>`;

		const result = await read(
			parseDocument(html, 'https://example.com/video-with-source'),
			{ url: 'https://example.com/video-with-source' }
		);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const exported = exportDocument(result.profile, { format: 'html' });
		expect(exported.status).toBe('success');
		if (exported.status === 'failure') return;

		expect(exported.output).toContain('<video');
		expect(exported.output).toContain('<source');
		expect(exported.output).toContain('https://example.com/video.mp4');
	});
});
