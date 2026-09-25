import { describe, expect, test } from 'vitest';
import { serializeFallbackBody } from '../../src/stages/normalize/fallback-body';
import { parseDocument } from '../helpers';

describe('RFC-6201 — serializeFallbackBody contract', () => {
	test('no body → empty string', () => {
		// Body is a getter-only accessor on real documents; exercise the
		// no-body branch with a minimal structural stub.
		const bodyless: { body: HTMLElement | null } = { body: null };
		expect(serializeFallbackBody(bodyless as Document, 'https://example.com/')).toBe('');
	});

	test('dangerous content is stripped from the output', () => {
		const doc = parseDocument(
			'<html><body><p>hi</p><script>alert(1)</script><style>p{}</style><template><b>t</b></template></body></html>'
		);
		const html = serializeFallbackBody(doc, 'https://example.com/');
		expect(html).toContain('hi');
		expect(html).not.toContain('script');
		expect(html).not.toContain('style');
		expect(html).not.toContain('template');
	});

	test('the live working document body is not mutated', () => {
		const doc = parseDocument(
			'<html><head><base href="https://base.example/dir/"></head><body><style>p{color:red}</style><a href="/x">l</a></body></html>'
		);
		const before = doc.body!.innerHTML;
		serializeFallbackBody(doc, 'https://example.com/page');
		expect(doc.body!.innerHTML).toBe(before);
		expect(doc.querySelector('style')).not.toBeNull();
		expect(doc.querySelector('a')!.getAttribute('href')).toBe('/x');
	});

	test('relative href/src resolve against the effective URL', () => {
		const doc = parseDocument(
			'<html><body><a href="rel/page">l</a><img src="img.png"></body></html>'
		);
		const html = serializeFallbackBody(doc, 'https://example.com/dir/page.html');
		expect(html).toContain('https://example.com/dir/rel/page');
		expect(html).toContain('https://example.com/dir/img.png');
	});

	test('document base href is honored as the resolution base', () => {
		const doc = parseDocument(
			'<html><head><base href="https://cdn.example/assets/"></head><body><img src="logo.png"></body></html>'
		);
		const html = serializeFallbackBody(doc, 'https://example.com/page.html');
		expect(html).toContain('https://cdn.example/assets/logo.png');
	});

	test('srcset and poster attributes are resolved', () => {
		const doc = parseDocument(
			'<html><body>' +
			'<img srcset="small.png 480w, large.png 1024w">' +
			'<video poster="cover.jpg"></video>' +
			'</body></html>'
		);
		const html = serializeFallbackBody(doc, 'https://example.com/');
		expect(html).toContain('https://example.com/small.png 480w');
		expect(html).toContain('https://example.com/large.png 1024w');
		expect(html).toContain('https://example.com/cover.jpg');
	});

	test('no effective URL and no document URL → relative URLs kept as-is', () => {
		const doc = parseDocument('<html><body><a href="rel/page">l</a></body></html>');
		const html = serializeFallbackBody(doc);
		expect(html).toContain('href="rel/page"');
	});

	test('no effective URL → document URL is used as the base', () => {
		const doc = parseDocument(
			'<html><body><a href="rel/page">l</a></body></html>',
			'https://doc.example/dir/'
		);
		const html = serializeFallbackBody(doc);
		expect(html).toContain('https://doc.example/dir/rel/page');
	});
});
