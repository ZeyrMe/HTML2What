import { describe, expect, test } from 'vitest';
import { cloneDocument } from '../../src/dom/clone-document';
import { getCloneErrorCode } from '../../src/dom/contracts';
import { parseDocument, normalizeHtmlAttributes } from '../helpers';

describe('RFC-2102 Story A DOM clone adapter error and repeatability contract', () => {
	test('returns a structured typed error for a document without a document element', () => {
		const source = parseDocument('<!doctype html><html><body><p>x</p></body></html>', 'https://example.com/article');
		source.documentElement.remove();

		const result = cloneDocument(source);

		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(getCloneErrorCode(result.error)).toBe('invalid-source');
		expect(result.error.message).toContain('document element');
		expect(Object.isFrozen(result.error)).toBe(true);
	});

	test('consecutive clones stay isolated from the source and from each other', () => {
		const source = parseDocument('<!doctype html><html><body><article><p>article content</p></article></body></html>', 'https://example.com/article');
		const before = normalizeHtmlAttributes(source.documentElement.outerHTML);
		const first = cloneDocument(source);
		const second = cloneDocument(source);

		expect(first.ok).toBe(true);
		expect(second.ok).toBe(true);
		if (!first.ok || !second.ok) return;

		expect(first.document).not.toBe(second.document);
		expect(first.document.documentElement).not.toBe(second.document.documentElement);

		first.document.querySelector('article')?.remove();
		expect(second.document.querySelector('article')).not.toBeNull();
		expect(source.querySelector('article')).not.toBeNull();
		expect(second.document.URL).toBe(source.URL);
		expect(normalizeHtmlAttributes(source.documentElement.outerHTML)).toBe(before);
	});
});
