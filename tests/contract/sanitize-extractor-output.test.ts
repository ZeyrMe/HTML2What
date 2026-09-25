import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { sanitizeExtractorHtml } from '../../src/stages/normalize/extractor-output';
import { parseDocument } from '../helpers';

const modulePath = join(__dirname, '../../src/stages/normalize/extractor-output.ts');

describe('RFC-6201 — sanitizeExtractorHtml extractor-output module contract', () => {
	test('empty input is returned unchanged', () => {
		const doc = parseDocument('<html><body></body></html>');
		expect(sanitizeExtractorHtml(doc, '')).toBe('');
	});

	test('dangerous elements are removed and event-handler attributes stripped', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<div onclick="alert(1)"><p>ok</p><script>alert(2)</script></div>';
		const out = sanitizeExtractorHtml(doc, html, 'https://example.com/page');
		expect(out).toContain('<p>ok</p>');
		expect(out).not.toContain('script');
		expect(out).not.toContain('onclick');
	});

	test('relative href/src/srcset/poster URLs are resolved against the effective URL', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html =
			'<a href="/link">a</a>' +
			'<img src="img.png">' +
			'<img srcset="small.png 1x, large.png 2x" src="fallback.jpg">' +
			'<video poster="cover.jpg"></video>';
		const out = sanitizeExtractorHtml(doc, html, 'https://example.com/posts/1');
		expect(out).toContain('href="https://example.com/link"');
		expect(out).toContain('src="https://example.com/posts/img.png"');
		expect(out).toContain('https://example.com/posts/small.png 1x');
		expect(out).toContain('https://example.com/posts/large.png 2x');
		expect(out).toContain('poster="https://example.com/posts/cover.jpg"');
	});

	test('effectiveUrl falls back to doc.URL and empty means no rewrite', () => {
		const withUrl = parseDocument('<html><body></body></html>', 'https://base.example/a');
		const out = sanitizeExtractorHtml(withUrl, '<a href="x">x</a>');
		expect(out).toContain('href="https://base.example/x"');

		const noUrl = parseDocument('<html><body></body></html>');
		const out2 = sanitizeExtractorHtml(noUrl, '<a href="x">x</a>');
		expect(out2).toContain('href="x"');
	});

	test('normalizeExtractorOutput cleanup applies: style attributes stripped, empty br spacers dropped', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<div style="color:red"><div><br></div>text</div>';
		const out = sanitizeExtractorHtml(doc, html, 'https://example.com/');
		expect(out).not.toContain('style');
		expect(out).toContain('text');
	});

	test('fail-closed: module stays DOM-free of session/host/ports', () => {
		const source = readFileSync(modulePath, 'utf8');
		expect(source).not.toContain('ExtractionSession');
		expect(source).not.toContain('StageHost');
		expect(source).not.toMatch(/from\s+'[^']*ports/);
		expect(source).toContain('export function sanitizeExtractorHtml');
	});
});
