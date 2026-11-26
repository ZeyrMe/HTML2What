import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import type {
	CanonicalDomNode,
	CanonicalDomNodeKind,
	CanonicalElementSemantics,
	DomCanonicalizerAdapter
} from '../../src/stages/normalize/dom-adapter';
import { canonicalizeProfile } from '../../src/stages/normalize/profile-canonicalizer';
import { parseDocument } from '../helpers';

type TestElement = Node & { readonly getAttribute: (name: string) => string | null };

function adaptSemanticDomNode(node: Node): CanonicalDomNode {
	const kindByNodeType: Readonly<Record<number, CanonicalDomNodeKind>> = {
		1: 'element',
		3: 'text',
		4: 'cdata-section',
		7: 'processing-instruction',
		8: 'comment',
		9: 'document',
		10: 'document-type',
		11: 'document-fragment'
	};
	const kind = kindByNodeType[node.nodeType] ?? 'document-fragment';
	const tagName = kind === 'element' ? node.nodeName.toLowerCase() : undefined;
	let semantics: CanonicalElementSemantics | undefined;
	if (tagName !== undefined) {
		const headingLevel = /^h[1-6]$/.test(tagName) ? Number(tagName[1]) : undefined;
		if (headingLevel !== undefined) {
			semantics = { role: 'heading', level: headingLevel };
		} else if (tagName === 'ul' || tagName === 'ol') {
			semantics = { role: 'list', ordered: tagName === 'ol' };
		} else if (tagName === 'a') {
			const element = node.nodeType === 1 ? (node as TestElement) : undefined;
			const href = element?.getAttribute('href') ?? null;
			if (href !== null) {
				const title = element?.getAttribute('title') ?? undefined;
				semantics = { role: 'link', href, ...(title === undefined ? {} : { title }) };
			}
		} else if (tagName === 'img') {
			const element = node.nodeType === 1 ? (node as TestElement) : undefined;
			const src = element?.getAttribute('src');
			if (src !== null && src !== undefined) {
				const alt = element?.getAttribute('alt') ?? undefined;
				const title = element?.getAttribute('title') ?? undefined;
				semantics = {
					role: 'image',
					src,
					...(alt === undefined ? {} : { alt }),
					...(title === undefined ? {} : { title })
				};
			}
		} else if (tagName === 'th' || tagName === 'td') {
			semantics = { role: 'table-cell', header: tagName === 'th' };
		}
	}
	return Object.freeze({
		kind,
		tagName,
		text: kind === 'text' || kind === 'cdata-section' ? node.nodeValue ?? '' : undefined,
		semantics,
		childNodes: Object.freeze(Array.from(node.childNodes, adaptSemanticDomNode)),
		location: undefined
	});
}

const adapter: DomCanonicalizerAdapter<Node> = { adapt: adaptSemanticDomNode };

function canonicalizeBody(html: string) {
	const document = parseDocument(`<html><body>${html}</body></html>`);
	if (document.body === null) throw new Error('test document has no body');
	return canonicalizeProfile(document.body, adapter);
}

describe(`RFC-3202 Story B canonicalizer (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('canonicalizes headings, blockquotes, nested ordered/unordered lists, and validates output', () => {
		const result = canonicalizeBody(
			'<h2>Title</h2><blockquote><p>Quote</p></blockquote><ol><li><p>One</p><ul><li><p>Nested</p></li></ul></li></ol>'
		);

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		expect(result.root.children.map((node) => node.kind)).toEqual(['heading', 'blockquote', 'list']);
		const heading = result.root.children[0];
		const quote = result.root.children[1];
		const list = result.root.children[2];
		if (heading?.kind !== 'heading' || quote?.kind !== 'blockquote' || list?.kind !== 'list') return;
		expect(heading.level).toBe(2);
		expect(quote.children[0]?.kind).toBe('paragraph');
		expect(list.ordered).toBe(true);
		expect(list.items[0]?.children.map((node) => node.kind)).toEqual(['paragraph', 'list']);
		const nested = list.items[0]?.children[1];
		expect(nested?.kind).toBe('list');
		if (nested?.kind === 'list') expect(nested.ordered).toBe(false);
	});

	test('keeps ragged table rows and separates header cells from body cells', () => {
		const result = canonicalizeBody(
			'<table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody><tr><td>only one</td></tr></tbody></table>'
		);

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		const table = result.root.children[0];
		expect(table?.kind).toBe('table');
		if (table?.kind !== 'table') return;
		expect(table.rows[0]?.cells).toHaveLength(2);
		expect(table.rows).toHaveLength(2);
		expect(table.rows[1]?.cells).toHaveLength(1);
		expect(table.rows[0]?.cells[0]?.children[0]?.kind).toBe('paragraph');
		expect(table.rows[1]?.cells[0]?.children[0]?.kind).toBe('paragraph');
	});

	test('canonicalizes figure captions, relative links, and relative images without URL rewriting', () => {
		const result = canonicalizeBody(
			'<figure><img src="../assets/cover.png" alt="Cover" title="Image title"><figcaption>Caption</figcaption></figure><p>Read <a href="./next" title="Next">next</a>.</p>'
		);

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		const figure = result.root.children[0];
		const paragraph = result.root.children[1];
		expect(figure?.kind).toBe('figure');
		expect(paragraph?.kind).toBe('paragraph');
		if (figure?.kind !== 'figure' || paragraph?.kind !== 'paragraph') return;
		expect(figure.caption?.[0]).toMatchObject({ kind: 'text', value: 'Caption' });
		const imageParagraph = figure.children[0];
		expect(imageParagraph?.kind).toBe('paragraph');
		if (imageParagraph?.kind === 'paragraph') {
			expect(imageParagraph.children[0]).toMatchObject({
				kind: 'image',
				src: '../assets/cover.png',
				alt: 'Cover',
				title: 'Image title'
			});
		}
		const link = paragraph.children.find((node) => node.kind === 'link');
		expect(link).toMatchObject({ kind: 'link', href: './next', title: 'Next' });
	});

	test('never copies raw class/id/data attributes into Profile output', () => {
		const result = canonicalizeBody(
			'<h2 class="heading-secret" id="dom-heading" data-level="2">Title</h2><p class="p-secret" data-x="raw">Text</p>'
		);
		expect(result.validation.ok).toBe(true);
		const serialized = JSON.stringify(result.profile);
		expect(serialized).not.toMatch(/heading-secret|dom-heading|data-level|p-secret|data-x/);
	});

	test('keeps structural canonicalization DOM-free and does not import content-boundary/rules/exporters', () => {
		const source = [
			readFileSync('src/stages/normalize/dom-adapter.ts', 'utf8'),
			readFileSync('src/stages/normalize/profile-canonicalizer.ts', 'utf8')
		].join('\n');
		expect(source).not.toMatch(/from\s+['"][^'"]*(?:content-boundary|rules?|exporter|linkedom|jsdom)[^'"]*['"]/i);
		expect(source).not.toMatch(/\b(?:document|window|fetch)\s*\./i);
	});
});
