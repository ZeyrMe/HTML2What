import { describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import { read, exportDocument } from '../../src/node';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

const body = '<article><h1>Document shell</h1><p>First paragraph with useful content.</p><p>Second paragraph with further details.</p></article>';

describe('Node HTML document shell', () => {
	test.each([
		['html omitted', `<!doctype html><head><title>Document shell</title></head><body>${body}</body>`],
		['body only', `<body>${body}</body>`],
		['body omitted', `<html><head><title>Document shell</title></head>${body}</html>`],
		['both omitted', `<title>Document shell</title>${body}`],
		['fragment', body],
		['comment resembling markup', `<!-- <html><body> -->${body}`],
		['multiple roots', '<p>First paragraph with useful content.</p><p>Second paragraph with further details.</p>'],
		['text before root', 'First paragraph with useful content.<p>Second paragraph with further details.</p>'],
		['bare text', 'First paragraph with useful content.Second paragraph with further details.'],
	])('preserves visible content when %s', async (_name, html) => {
		const dom = new JSDOM(html, { url: 'https://example.test/shell' });
		try {
			const actual = parseLinkedomHTML(html);
			expect(actual.documentElement.localName).toBe('html');
			expect(actual.head.parentNode).toBe(actual.documentElement);
			expect(actual.body.parentNode).toBe(actual.documentElement);
			expect(actual.body.textContent).toBe(dom.window.document.body.textContent);
			const result = await read(html, { url: 'https://example.test/shell' });
			expect(result.status).toBe('success');
			if (result.status !== 'success') throw new Error(result.error.message);
			const plain = exportDocument(result.profile, { format: 'plain' });
			expect(plain.status).toBe('success');
			if (plain.status === 'failure') throw new Error(plain.error.message);
			expect(plain.output).toContain('First paragraph with useful content.');
			expect(plain.output).toContain('Second paragraph with further details.');
		} finally {
			dom.window.close();
		}
	});

	test.each(['', ' \n\t', '<!-- no content -->', '<!doctype html>'])('keeps unreadable input rejected (%j)', async html => {
		const result = await read(html, { url: 'https://example.test/shell' });
		expect(result.status).toBe('failure');
	});

	test('preserves doctype, shell attributes, metadata and body child order', () => {
		const doc = parseLinkedomHTML('<!doctype html><head lang="en"><title>A &amp; B</title><meta name="author" content="Writer"></head><p>Before</p><body class="article"><p>Inside</p></body><p>After</p>', 'https://example.test/base');
		expect(doc.doctype?.name).toBe('html');
		expect(doc.head.getAttribute('lang')).toBe('en');
		expect(doc.head.querySelector('title')?.textContent).toBe('A & B');
		expect(doc.head.querySelector('meta')?.getAttribute('content')).toBe('Writer');
		expect(doc.body.className).toBe('article');
		expect(doc.body.textContent).toBe('BeforeInsideAfter');
		expect(doc.URL).toBe('https://example.test/base');
	});

	test('keeps a complete shell and raw text untouched', () => {
		const html = '<!doctype html><html lang="en"><head><title>Title</title><script>const example = "<html><body>";</script></head><body data-source="raw"><pre>&lt;body&gt;  &amp; text</pre><template><p>Inert</p></template></body></html>';
		const doc = parseLinkedomHTML(html);
		expect(doc.documentElement.getAttribute('lang')).toBe('en');
		expect(doc.body.getAttribute('data-source')).toBe('raw');
		expect(doc.querySelector('script')?.textContent).toBe('const example = "<html><body>";');
		expect(doc.querySelector('pre')?.textContent).toBe('<body>  & text');
		expect(doc.querySelectorAll('body')).toHaveLength(1);
	});
});
