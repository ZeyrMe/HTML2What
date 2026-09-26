import { readFileSync } from 'node:fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { recoverMediaFamily } from '../../src/stages/recover/media';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

describe('media recover stage — video controls and lite-youtube standardization', () => {
	test('adds controls to video elements without them', () => {
		const document = parseDocument(
			'<div id="root"><video src="https://example.test/a.mp4"></video></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverMediaFamily(root, document, 'https://example.test/page');
		const video = root.querySelector('video')!;
		expect(video.hasAttribute('controls')).toBe(true);
		expect(stats.processedCount).toBeGreaterThanOrEqual(1);
	});

	test('converts lite-youtube to the equivalent embed iframe', () => {
		const document = parseDocument(
			'<div id="root"><lite-youtube videoid="dQw4w9WgXcQ" videotitle="Rick"></lite-youtube></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverMediaFamily(root, document, null);
		const iframe = root.querySelector('iframe');
		expect(iframe).not.toBeNull();
		expect(root.querySelector('lite-youtube')).toBeNull();
		// width/height are set through the IDL properties (verbatim legacy
		// behavior); linkedom keeps them as properties, jsdom reflects them
		// as attributes, so accept either shape.
		const width = iframe!.getAttribute('width') ?? (iframe as HTMLIFrameElement).width;
		const height = iframe!.getAttribute('height') ?? (iframe as HTMLIFrameElement).height;
		expect(String(width)).toBe('560');
		expect(String(height)).toBe('315');
		expect(iframe!.getAttribute('src')).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
		expect(iframe!.getAttribute('title')).toBe('Rick');
		const frameBorder = iframe!.getAttribute('frameborder') ?? (iframe as HTMLIFrameElement).frameBorder;
		expect(String(frameBorder)).toBe('0');
		const allow = iframe!.getAttribute('allow') ?? (iframe as HTMLIFrameElement).allow;
		expect(allow).toBe(
			'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
		);
		expect(iframe!.hasAttribute('allowfullscreen')).toBe(true);
		expect(stats.processedCount).toBeGreaterThanOrEqual(1);
	});

	test('lite-youtube without videoid is kept as the original node', () => {
		const document = parseDocument('<div id="root"><lite-youtube></lite-youtube></div>');
		const root = document.getElementById('root')!;
		const stats = recoverMediaFamily(root, document, null);
		const lite = root.querySelector('lite-youtube');
		expect(lite).not.toBeNull();
		expect(root.querySelector('iframe')).toBeNull();
		expect(stats.processedCount).toBe(0);
	});

	test('lite-youtube without videotitle uses the default title', () => {
		const document = parseDocument(
			'<div id="root"><lite-youtube videoid="abc123"></lite-youtube></div>'
		);
		const root = document.getElementById('root')!;
		recoverMediaFamily(root, document, null);
		expect(root.querySelector('iframe')!.getAttribute('title')).toBe('YouTube video player');
	});

	test('is idempotent: a second pass is a no-op', () => {
		const document = parseDocument(
			'<div id="root"><video src="https://example.test/a.mp4"></video>' +
				'<lite-youtube videoid="dQw4w9WgXcQ"></lite-youtube></div>'
		);
		const root = document.getElementById('root')!;
		const first = recoverMediaFamily(root, document, 'https://example.test/page');
		const before = root.innerHTML;
		const second = recoverMediaFamily(root, document, 'https://example.test/page');
		expect(root.innerHTML).toBe(before);
		expect(second.processedCount).toBe(0);
		expect(first.processedCount).toBeGreaterThanOrEqual(2);
	});

	test('fail-closed: normalize no longer owns the video/lite-youtube media branches', () => {
		const elementsSource = readFileSync(
			join(srcRoot, 'stages/normalize/elements.ts'),
			'utf8'
		);
		expect(elementsSource).not.toContain('lite-youtube');
		expect(elementsSource).not.toContain('video:not([controls])');
		const mediaSource = readFileSync(join(srcRoot, 'stages/recover/media.ts'), 'utf8');
		expect(mediaSource).toContain("'lite-youtube'");
		expect(mediaSource).toContain('standardizeMediaElements');
		expect(mediaSource).toContain("el.hasAttribute('controls')");
	});

	test('the existing media recover handler behavior is unchanged (healthy src untouched)', () => {
		const document = parseDocument(
			'<div id="root"><img src="https://example.test/pic.png" alt="pic"></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverMediaFamily(root, document, 'https://example.test/page');
		const img = root.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('https://example.test/pic.png');
		expect(stats.processedCount).toBe(0);
	});
});
