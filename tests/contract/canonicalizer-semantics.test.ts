import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import type { ProfileCalloutKind } from '../../src/profile/nodes';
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
	const element = node.nodeType === 1 ? (node as TestElement) : undefined;
	let semantics: CanonicalElementSemantics | undefined;
	if (tagName === 'pre') {
		const language = element?.getAttribute('data-lang') ?? undefined;
		semantics = {
			role: 'code-block',
			value: node.textContent ?? '',
			...(language === undefined ? {} : { language })
		};
	} else if (tagName === 'code') {
		semantics = { role: 'code-inline', value: node.textContent ?? '' };
	} else if (tagName === 'div' && element?.getAttribute('data-math') === 'block') {
		semantics = { role: 'math-block', value: node.textContent ?? '' };
	} else if (tagName === 'span' && element?.getAttribute('data-math') === 'inline') {
		semantics = { role: 'math-inline', value: node.textContent ?? '' };
	} else if (tagName === 'sup') {
		const reference = element?.getAttribute('data-footnote-ref');
		if (reference !== null && reference !== undefined) {
			semantics = { role: 'footnote-ref', reference };
		}
	} else if (tagName === 'aside') {
		const rawKind = element?.getAttribute('data-callout');
		if (rawKind !== null && rawKind !== undefined) {
			semantics = { role: 'callout', calloutKind: rawKind as ProfileCalloutKind };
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

describe(`RFC-3202 Story C canonicalizer (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
	test('maps protected code evidence to verbatim code blocks and inline code with language', () => {
		const result = canonicalizeBody(
			'<pre data-lang="typescript">const  x = 1;\n\treturn x;</pre><p>Use <code>  x  </code>.</p>'
		);

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		const codeBlock = result.root.children[0];
		const paragraph = result.root.children[1];
		expect(codeBlock).toMatchObject({
			kind: 'codeBlock',
			value: 'const  x = 1;\n\treturn x;',
			language: 'typescript'
		});
		expect(paragraph?.kind).toBe('paragraph');
		if (paragraph?.kind === 'paragraph') {
			expect(paragraph.children.find((node) => node.kind === 'codeInline')).toMatchObject({
				kind: 'codeInline',
				value: '  x  '
			});
		}
	});

	test('maps display and inline math to verbatim LaTeX Profile fields', () => {
		const result = canonicalizeBody('<div data-math="block"> x^2 + y^2 </div><p>Inline <span data-math="inline">\\alpha + \\beta</span></p>');

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		expect(result.root.children[0]).toMatchObject({ kind: 'mathBlock', value: ' x^2 + y^2 ' });
		const paragraph = result.root.children[1];
		if (paragraph?.kind !== 'paragraph') return;
		expect(paragraph.children.find((node) => node.kind === 'mathInline')).toMatchObject({
			kind: 'mathInline',
			value: '\\alpha + \\beta'
		});
	});

	test('maps footnote references and callouts without retaining source attributes', () => {
		const result = canonicalizeBody(
			'<aside data-callout="warning" class="callout-secret"><p>Pay attention.</p></aside><p>See <sup data-footnote-ref="note-1" data-extra="raw">1</sup>.</p>'
		);

		expect(result.issues).toEqual([]);
		expect(result.validation.ok).toBe(true);
		expect(result.root.children[0]).toMatchObject({ kind: 'callout', calloutKind: 'warning' });
		const paragraph = result.root.children[1];
		if (paragraph?.kind !== 'paragraph') return;
		expect(paragraph.children.find((node) => node.kind === 'footnoteRef')).toMatchObject({
			kind: 'footnoteRef',
			reference: 'note-1'
		});
		const serialized = JSON.stringify(result.profile);
		expect(serialized).not.toMatch(/callout-secret|data-extra|data-callout/);
	});

	test('reports invalid footnote and callout semantics instead of silently accepting them', () => {
		const invalidFootnote = canonicalizeBody('<sup data-footnote-ref="">1</sup>');
		const invalidCallout = canonicalizeBody('<aside data-callout="unsupported"><p>Body</p></aside>');

		expect(invalidFootnote.issues.map((issue) => issue.code)).toContain('invalid-footnote-reference');
		expect(invalidCallout.issues.map((issue) => issue.code)).toContain('invalid-callout-kind');
	});

	test('keeps semantic canonicalization independent of DOM implementations and exporter/rule modules', () => {
		const source = [
			readFileSync('src/stages/normalize/dom-adapter.ts', 'utf8'),
			readFileSync('src/stages/normalize/profile-canonicalizer.ts', 'utf8')
		].join('\n');
		expect(source).not.toMatch(/from\s+['"][^'"]*(?:linkedom|jsdom|rules?|source|exporter)[^'"]*['"]/i);
		expect(source).not.toMatch(/\b(?:document|window|fetch)\s*\./i);
	});
});
