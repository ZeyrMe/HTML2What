import { readdirSync } from 'fs';
import { join, basename, extname } from 'path';
import { parseLinkedomHTML } from '../src/utils/linkedom-compat';
import { parseHTML, serializeHTML } from '../src/utils/dom';

const USE_JSDOM = process.env.DOM === 'jsdom';

export function getFixtures(): Array<{ name: string; path: string }> {
	const fixturesDir = join(__dirname, 'fixtures');
	const files = readdirSync(fixturesDir).filter(file => file.endsWith('.html'));

	return files.map(file => {
		const name = basename(file, extname(file));
		const path = join(fixturesDir, file);
		return { name, path };
	});
}

function parseWithJSDOM(html: string, url?: string): Document {
	const { JSDOM, VirtualConsole } = require('jsdom');
	const dom = new JSDOM(html, {
		url,
		storageQuota: 10000000,
		virtualConsole: new VirtualConsole().sendTo(console, { omitJSDOMErrors: true })
	});
	return dom.window.document;
}

export const parseDocument = USE_JSDOM ? parseWithJSDOM : parseLinkedomHTML;

/**
 * RFC-6201 Story D batch 4 — canonical content claim for migrated tests.
 *
 * The canonical equivalent of the legacy `DefuddleResponse.content` HTML
 * string is the hard-fork `read` Profile exported through `exportDocument`
 * with the `html` format. Failures throw (test-only helper).
 */
export async function canonicalContentHtml(
	input: string | Document,
	url?: string
): Promise<string> {
	const { read, exportDocument } = await import('../src/node');
	const result = await read(input, url === undefined ? undefined : { url });
	if (result.status !== 'success') {
		throw new Error(`canonical read failed: ${result.error.message}`);
	}
	const exported = exportDocument(result.profile, { format: 'html' });
	if (exported.status === 'failure') {
		throw new Error(`canonical html export failed: ${exported.error.message}`);
	}
	return exported.output;
}

// Attribute insertion order varies across DOM implementations. Parse both
// sides with the same DOM and sort attributes without dropping their values.
export function normalizeHtmlAttributes(html: string): string {
	const doc = parseLinkedomHTML('<html><body></body></html>');
	const container = doc.createElement('div');
	container.appendChild(parseHTML(doc, html));
	for (const el of container.querySelectorAll('*')) {
		const attributes = Array.from(el.attributes).map(attr => [attr.name, attr.value] as const);
		for (const [name] of attributes) el.removeAttribute(name);
		for (const [name, value] of attributes.sort(([a], [b]) => a.localeCompare(b))) el.setAttribute(name, value);
	}
	return serializeHTML(container);
}

export function normalizeMarkdownHtml(markdown: string): string {
	// Keep code examples byte-for-byte, including examples containing SVG.
	let fence = '';
	let prose = '';
	let result = '';
	const flush = () => {
		result += prose.replace(/<svg\b[\s\S]*?<\/svg>/gi, normalizeHtmlAttributes);
		prose = '';
	};
	for (const line of markdown.match(/[^\n]*\n|[^\n]+$/g) || []) {
		const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)/);
		const markerToken = marker?.[1] || '';
		const markerSuffix = marker?.[2] || '';
		if (fence) {
			result += line;
			if (markerToken[0] === fence[0] && markerToken.length >= fence.length && !markerSuffix.trim()) fence = '';
		} else if (marker) {
			flush();
			fence = markerToken;
			result += line;
		} else {
			prose += line;
		}
	}
	flush();
	return result;
}

export interface DomFingerprint {
	readonly serialized: string;
	readonly nodeCount: number;
	readonly criticalAttributes: readonly string[];
}

/** Capture structural and mutation-sensitive state from a caller-owned document. */
export function fingerprintDocument(doc: Document): DomFingerprint {
	const criticalAttributes = Array.from(doc.querySelectorAll('img,source,video,audio,track,iframe,script,style,noscript'))
		.map(element => {
			const attributes = Array.from(element.attributes)
				.map(attribute => `${attribute.name}=${attribute.value}`)
				.sort()
			return `${element.tagName.toLowerCase()}|${attributes.join('&')}|${element.textContent ?? ''}`;
		})
		.sort();

	return {
		serialized: normalizeHtmlAttributes(doc.documentElement.outerHTML),
		nodeCount: doc.querySelectorAll('*').length,
		criticalAttributes
	};
}
