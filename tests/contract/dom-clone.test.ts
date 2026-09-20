import { describe, expect, test } from 'vitest';
import { cloneDocument } from '../../src/dom/clone-document';
import { parseDocument } from '../helpers';

const HTML = '<!doctype html><html><head><base href="https://example.com/base/"><meta name="description" content="kept"></head><body><template id="template"><span>template content</span></template><noscript><p>noscript content</p></noscript><script>window.__cloneMustNotRun = true;</script><article><p>article content</p></article></body></html>';

describe('RFC-2102 Story A DOM clone adapter', () => {
	test('clones structure without sharing the source document', () => {
		const source = parseDocument(HTML, 'https://example.com/article');
		const result = cloneDocument(source);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const clone = result.document;

		expect(clone).not.toBe(source);
		expect(clone.documentElement).not.toBe(source.documentElement);
		expect(clone.doctype?.name).toBe(source.doctype?.name);
		expect(clone.head.querySelector('base')?.getAttribute('href')).toBe('https://example.com/base/');
		expect(clone.head.querySelector('meta')?.getAttribute('content')).toBe('kept');
		expect(clone.querySelector('template')?.textContent).toContain('template content');
		expect(clone.querySelector('noscript')?.textContent).toContain('noscript content');
		expect(clone.querySelector('script')?.textContent).toContain('__cloneMustNotRun');
		expect(clone.querySelector('article')?.textContent).toContain('article content');
	});

	test('preserves the source URL while keeping mutations isolated', () => {
		const source = parseDocument(HTML, 'https://example.com/article');
		const result = cloneDocument(source);

		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.document.URL).toBe(source.URL);
		result.document.querySelector('article')?.remove();
		expect(source.querySelector('article')).not.toBeNull();
	});
});
