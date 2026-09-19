import { parseHTML } from 'linkedom';

/**
 * Parse HTML with linkedom and apply polyfills for missing DOM APIs
 * (styleSheets, getComputedStyle) that defuddle's internals expect.
 */
export function parseLinkedomHTML(html: string, url?: string): Document {
	const { document } = parseHTML(html);
	// document.URL is read-only per spec, but linkedom allows mutation.
	// This sets the base URL for relative URL resolution and extractor matching.
	if (url) Reflect.set(document, 'URL', url);
	return document;
}
