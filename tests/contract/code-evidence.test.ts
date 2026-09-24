import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as publicEntry from '../helpers/legacy-facade';
import * as publicFullEntry from '../helpers/legacy-facade';
import type { DomElement, DomNode, DomTextualNode } from '../../src/handlers/contracts';
import {
	MAX_CODE_EVIDENCE_NODES,
	looksLikeCodeElement,
	readCodeEvidence,
} from '../../src/handlers/code/evidence-reader';
import { parseDocument } from '../helpers';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

const ROOT = __dirname.replace(/\/tests\/contract$/, '');
const FIXTURES = [
	'code-blocks--chroma-linenums.html',
	'code-blocks--hexo-br.html',
	'codeblocks--chatgpt-codemirror.html',
	'codeblocks--chroma-inline-linenums.html',
	'codeblocks--chroma-line-spans.html',
	'codeblocks--code-pre-nesting.html',
	'codeblocks--flex-row-gutter.html',
	'codeblocks--hljs-header.html',
	'codeblocks--mintlify.html',
	'codeblocks--pygments-lineno.html',
	'codeblocks--react-syntax-highlighter-linenums.html',
	'codeblocks--rehype-pretty-code.html',
	'codeblocks--rehype-pretty-copy.html',
	'codeblocks--rockthejvm.com-articles-kotlin-101-type-classes.html',
	'codeblocks--rouge-linenums.html',
	'codeblocks--stripe.html',
	'issues--159-lean-verso-code-blocks.html',
	'issues--159-lean-verso-empty-line-preserved.html',
	'issues--159-lean-verso-grouped-blocks.html',
] as const;

interface StructuralNode {
	nodeType?: number;
	tagName?: string;
	attributes?: Iterable<{ name?: unknown; value?: unknown }>;
	childNodes?: Iterable<unknown>;
	textContent?: unknown;
}

interface MutableElement {
	nodeKind: 'element';
	tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	textContent: string;
}

function snapshot(node: unknown, parent: MutableElement | null = null): DomNode {
	const source = node as StructuralNode;
	if (source.nodeType !== 1) {
		const textual: DomTextualNode = {
			nodeKind: source.nodeType === 4 ? 'cdata-section' : source.nodeType === 8 ? 'comment' : 'text',
			text: String(source.textContent ?? ''),
		};
		return textual;
	}

	const attributes: Record<string, string> = {};
	for (const attribute of source.attributes ?? []) {
		if (typeof attribute.name === 'string' && typeof attribute.value === 'string') {
			attributes[attribute.name] = attribute.value;
		}
	}
	const element: MutableElement = {
		nodeKind: 'element',
		tagName: String(source.tagName ?? '').toLowerCase(),
		attributes,
		childNodes: [],
		parent,
		textContent: String(source.textContent ?? ''),
	};
	element.childNodes = Array.from(source.childNodes ?? [], child => snapshot(child, element));
	return element;
}

function structuralCandidate(document: Document): Element | null {
	return document.querySelector('pre, code, .highlight, .chroma, .syntaxhighlighter, .code-block, [data-lang]');
}

function readFixture(name: string): ReturnType<typeof readCodeEvidence> {
	const document = parseDocument(readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8'));
	const candidate = structuralCandidate(document);
	if (!candidate) throw new Error(`${name}: no code candidate`);
	return readCodeEvidence(snapshot(candidate));
}

function readSynthetic(html: string, selector = 'pre'): ReturnType<typeof readCodeEvidence> {
	const document = parseLinkedomHTML(`<!doctype html><html><body>${html}</body></html>`);
	const candidate = document.querySelector(selector);
	if (!candidate) throw new Error(`selector '${selector}' did not match`);
	return readCodeEvidence(snapshot(candidate));
}

describe('RFC-4403 Story A code evidence reader', () => {
	test('reads every code fixture without mutating the input DOM', () => {
		for (const name of FIXTURES) {
			const html = readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8');
			const document = parseDocument(html);
			const before = document.documentElement.outerHTML;
			const candidate = structuralCandidate(document);
			if (!candidate) throw new Error(`${name}: no code candidate`);
			const result = readCodeEvidence(snapshot(candidate));
			expect(result.ok, name).toBe(true);
			if (result.ok) expect(result.value.isCodeBlock, name).toBe(true);
			expect(document.documentElement.outerHTML, name).toBe(before);
		}
	});

	test('normalizes explicit aliases, reports provenance aliases, and never guesses plain code', () => {
		const result = readSynthetic('<pre class="language-js"><code class="language-javascript">const x = 1;</code></pre>');
		expect(result).toMatchObject({ ok: true, value: { primaryIndex: 0, languageConflict: false } });
		if (result.ok) {
			expect(result.value.languages[0]).toMatchObject({ stableId: 'javascript', source: 'class-prefix' });
			expect(result.value.languages[0]?.aliases).toEqual(['js', 'javascript']);
		}

		const plain = readSynthetic('<pre><code>opaque source</code></pre>');
		expect(plain).toMatchObject({ ok: true, value: { languages: [], primaryIndex: -1 } });
	});

	test('keeps explicit conflicts visible and captures line numbers, captions, and highlighter shape', () => {
		const result = readSynthetic(
			'<figure><figcaption>example.py</figcaption><div class="highlight chroma" data-lang="python"><table class="lntable"><tr><td class="lnt"><pre>10\n11</pre></td><td><pre><code class="language-javascript"><span class="token keyword">const</span> x</code></pre></td></tr></table></div></figure>',
			'figure',
		);
		expect(result).toMatchObject({ ok: true, value: { highlighter: 'chroma', primaryIndex: 0, languageConflict: false, tokenSpanPresent: true } });
		if (result.ok) {
			expect(result.value.languages[0]?.stableId).toBe('python');
			expect(result.value.lineNumbers.some(line => line.kind === 'chroma-lntable')).toBe(true);
			expect(result.value.captions.some(caption => caption.text === 'example.py')).toBe(true);
		}

		const conflict = readSynthetic('<pre data-lang="python" data-language="javascript">x</pre>');
		expect(conflict).toMatchObject({ ok: true, value: { languageConflict: true } });
		if (conflict.ok) expect(conflict.value.languages[0]?.stableId).toBe('python');
	});

	test('fails closed for malformed and oversized candidates', () => {
		for (const input of [null, undefined, 42, 'pre', { nodeKind: 'text' }]) {
			expect(readCodeEvidence(input)).toMatchObject({ ok: false, error: { code: 'not-an-element' } });
		}

		const children: DomNode[] = Array.from({ length: MAX_CODE_EVIDENCE_NODES + 1 }, () => ({
			nodeKind: 'element',
			tagName: 'span',
			attributes: {},
			childNodes: [],
			parent: null,
			textContent: 'x',
		}));
		const oversized: DomElement = {
			nodeKind: 'element',
			tagName: 'pre',
			attributes: {},
			childNodes: children,
			parent: null,
			textContent: 'x',
		};
		expect(readCodeEvidence(oversized)).toMatchObject({ ok: false, error: { code: 'too-large' } });
	});

	test('exposes a structural presence check without leaking the reader through public APIs', () => {
		const document = parseLinkedomHTML('<!doctype html><html><body><pre class="language-rust">fn main() {}</pre><p>plain</p></body></html>');
		const pre = document.querySelector('pre');
		const paragraph = document.querySelector('p');
		if (!pre || !paragraph) throw new Error('synthetic nodes missing');
		expect(looksLikeCodeElement(snapshot(pre))).toBe(true);
		expect(looksLikeCodeElement(snapshot(paragraph))).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(publicEntry, 'readCodeEvidence')).toBe(false);
		expect(Object.prototype.hasOwnProperty.call(publicFullEntry, 'readCodeEvidence')).toBe(false);
	});
});
