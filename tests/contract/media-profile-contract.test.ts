import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import { parseDocument } from '../helpers';

const URL_ = 'https://example.com/media-contract';

const HTML = `<!DOCTYPE html>
<html><head><title>Media contract</title></head><body><article>
<h1>Media contract</h1>
<p>This paragraph establishes a real article body before the embedded video. It contains enough prose for the media element to be treated as article content rather than a short pre-content player widget, and it describes the recording in a normal editorial context.</p>
<video controls poster="https://example.com/poster.jpg">
  <source src="https://example.com/video.webm" type="video/webm">
  <source src="https://example.com/video.mp4" type="video/mp4">
</video>
</article></body></html>`;

async function readProfile() {
	const result = await read(parseDocument(HTML, URL_), { url: URL_ });
	expect(result.status).toBe('success');
	if (result.status !== 'success') throw new Error(result.error.message);
	return result.profile;
}

describe('RFC-6201 canonical media contract', () => {
	test('preserves closed video/source evidence in HTML export', async () => {
		const profile = await readProfile();
		const result = exportDocument(profile, { format: 'html' });
		expect(result.status).toBe('success');
		if (result.status === 'failure') return;
		expect(result.output).toContain('<video controls');
		expect(result.output).toContain('poster="https://example.com/poster.jpg"');
		expect(result.output).toContain('src="https://example.com/video.webm"');
		expect(result.output).toContain('type="video/mp4"');
	});

	test.each(['commonmark', 'gfm', 'obsidian'] as const)(
		'uses explicit reachable-source degradation for %s',
		async (format) => {
			const profile = await readProfile();
			const result = exportDocument(profile, { format });
			expect(result.status).toBe('lossy');
			if (result.status !== 'lossy') return;
			expect(result.output).toContain('https://example.com/video.webm');
			expect(result.degradations.some((entry) => entry.kind === 'media')).toBe(true);
		}
	);

	test('uses an explicit diagnostic while keeping plain text readable', async () => {
		const profile = await readProfile();
		const result = exportDocument(profile, { format: 'plain' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toContain('https://example.com/video.webm');
		expect(result.diagnostics.some((entry) => entry.code === 'plain-text/media-fallback')).toBe(true);
	});

	test('drops unsafe source candidates and keeps safe candidates', async () => {
		const html = HTML.replace(
			'https://example.com/video.webm',
			'javascript:alert(1)'
		);
		const result = await read(parseDocument(html, URL_), { url: URL_ });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const exported = exportDocument(result.profile, { format: 'html' });
		expect(exported.status).toBe('success');
		if (exported.status === 'failure') return;
		expect(exported.output).not.toContain('javascript:');
		expect(exported.output).toContain('https://example.com/video.mp4');
	});
});
