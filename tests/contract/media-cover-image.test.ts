import { describe, expect, test } from 'vitest';
import { removeCoverImage } from '../../src/stages/normalize/media-resources';
import { parseDocument } from '../helpers';

function body(html: string): Element {
	const doc = parseDocument(`<html><body>${html}</body></html>`);
	return doc.body;
}

describe('RFC-6201 — normalize media-resources removeCoverImage contract', () => {
	test('empty metadata image is a no-op returning undefined', () => {
		const el = body('<p><img src="https://example.com/cover.jpg"></p>');
		expect(removeCoverImage(el, '')).toBeUndefined();
		expect(el.querySelectorAll('img')).toHaveLength(1);
	});

	test('data: images are skipped', () => {
		const el = body('<p><img src="data:image/png;base64,AAAA"></p>');
		expect(removeCoverImage(el, 'data:image/png;base64,AAAA')).toBeUndefined();
		expect(el.querySelectorAll('img')).toHaveLength(1);
	});

	test('matches via normalized URL (protocol and query ignored)', () => {
		const el = body('<p><img src="https://example.com/cover.jpg?w=100"></p>');
		const best = removeCoverImage(el, 'http://example.com/cover.jpg');
		expect(best).toBe('https://example.com/cover.jpg?w=100');
		expect(el.querySelectorAll('img')).toHaveLength(0);
	});

	test('selects the largest srcset URL', () => {
		const el = body(
			'<p><img src="https://example.com/cover.jpg?w=100" srcset="https://example.com/cover-400.jpg 400w, https://example.com/cover-1200.jpg 1200w"></p>'
		);
		const best = removeCoverImage(el, 'https://example.com/cover.jpg');
		expect(best).toBe('https://example.com/cover-1200.jpg');
		expect(el.querySelectorAll('img')).toHaveLength(0);
	});

	test('figure with figcaption is kept but best URL is returned', () => {
		const el = body(
			'<figure><img src="https://example.com/cover.jpg" srcset="https://example.com/cover-800.jpg 800w"><figcaption>Credit</figcaption></figure>'
		);
		const best = removeCoverImage(el, 'https://example.com/cover.jpg');
		expect(best).toBe('https://example.com/cover-800.jpg');
		expect(el.querySelectorAll('img')).toHaveLength(1);
	});

	test('ordinary matching image outside a captioned figure is removed', () => {
		const el = body(
			'<figure><img src="https://example.com/cover.jpg"></figure>'
		);
		const best = removeCoverImage(el, 'https://example.com/cover.jpg');
		expect(best).toBe('https://example.com/cover.jpg');
		expect(el.querySelectorAll('img')).toHaveLength(0);
	});

	test('no matching image returns undefined and removes nothing', () => {
		const el = body('<p><img src="https://example.com/other.jpg"></p>');
		expect(removeCoverImage(el, 'https://example.com/cover.jpg')).toBeUndefined();
		expect(el.querySelectorAll('img')).toHaveLength(1);
	});
});
