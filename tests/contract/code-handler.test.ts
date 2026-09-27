import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { validateDiagnosticDetails } from '../../src/diagnostics/catalog';
import type { DomAdapter, DomElement, DomNode, DomTextualNode, HandlerResult } from '../../src/handlers/contracts';
import {
	CODE_CAPTION_ATTR,
	CODE_ENGINE_ATTR,
	CODE_LANGUAGE_ATTR,
	CODE_STATE_ATTR,
	codeRecoverHandler,
} from '../../src/handlers/code/recover-handler';
import { MAX_CODE_EVIDENCE_NODES } from '../../src/handlers/code/evidence-reader';
import { validateHandlerResult } from '../../src/handlers/validation';
import * as publicEntry from '../../src/node';
import * as publicFullEntry from '../../src/browser';

interface MutableElement {
	readonly nodeKind: 'element';
	readonly tagName: string;
	attributes: Record<string, string>;
	childNodes: DomNode[];
	parent: MutableElement | null;
	readonly textContent: string;
}

function element(tagName: string, attributes: Record<string, string> = {}, ...children: DomNode[]): MutableElement {
	const result: MutableElement = {
		nodeKind: 'element', tagName, attributes, childNodes: [], parent: null,
		get textContent() {
			return this.childNodes.map(child => child.nodeKind === 'element' ? child.textContent : child.text).join('');
		},
	};
	for (const child of children) append(result, child);
	return result;
}

function txt(text: string): DomTextualNode { return { nodeKind: 'text', text }; }
function mutable(node: DomElement): MutableElement { return node as MutableElement; }

function detach(child: DomNode): void {
	if (child.nodeKind !== 'element' || child.parent === null) return;
	const parent = mutable(child.parent);
	parent.childNodes = parent.childNodes.filter(node => node !== child);
	mutable(child).parent = null;
}

function append(parent: MutableElement, child: DomNode): void {
	detach(child);
	parent.childNodes.push(child);
	if (child.nodeKind === 'element') mutable(child).parent = parent;
}

function adapter(): DomAdapter {
	return {
		createElement: tag => element(tag),
		createTextNode: txt,
		appendChild(parent, child) { append(mutable(parent), child); return child; },
		insertBefore(parent, child, reference) {
			const target = mutable(parent);
			detach(child);
			const index = reference === null ? target.childNodes.length : target.childNodes.indexOf(reference);
			target.childNodes.splice(index, 0, child);
			if (child.nodeKind === 'element') mutable(child).parent = target;
			return child;
		},
		removeChild(parent, child) {
			const target = mutable(parent);
			target.childNodes = target.childNodes.filter(node => node !== child);
			if (child.nodeKind === 'element') mutable(child).parent = null;
			return child;
		},
		replaceChild(parent, next, previous) {
			const target = mutable(parent);
			const index = target.childNodes.indexOf(previous);
			detach(next);
			if (index >= 0) target.childNodes[index] = next;
			if (previous.nodeKind === 'element') mutable(previous).parent = null;
			if (next.nodeKind === 'element') mutable(next).parent = target;
			return previous;
		},
		setAttribute(target, name, value) { mutable(target).attributes[name] = value; },
		removeAttribute(target, name) { delete mutable(target).attributes[name]; },
	};
}

const port = adapter();
const context = { adapter: port, params: {}, sourceUrl: 'https://example.test/code' };

function run(candidate: MutableElement): HandlerResult {
	const result = codeRecoverHandler.run(candidate, context);
	expect(validateHandlerResult(result, { stage: 'recover' }).ok).toBe(true);
	for (const diagnostic of result.diagnostics) {
		expect(validateDiagnosticDetails(diagnostic.code, diagnostic.details).ok).toBe(true);
	}
	return result;
}

function recovered(parent: MutableElement): MutableElement {
	const pre = parent.childNodes.find((node): node is DomElement => node.nodeKind === 'element' && node.tagName === 'pre');
	if (!pre) throw new Error('recovered pre not found');
	return mutable(pre);
}

describe('RFC-6201 code handler boundary', () => {
	test('source boundary is fail-closed: no host globals, DOM libraries, or off-contract imports', () => {
		const allowedImports = new Set(['../contracts', './evidence-reader', './evidence-contracts']);
		const allowedRecoverImports = new Set([
			'../../diagnostics/catalog',
			'../../diagnostics/provenance',
			'../contracts',
			'./evidence-reader',
			'./evidence-contracts',
		]);
		for (const name of ['evidence-contracts.ts', 'evidence-reader.ts'] as const) {
			const source = readFileSync(join(__dirname, '../../src/handlers/code', name), 'utf8');
			const imports = [...source.matchAll(/from '([^']+)';/g)].map(m => m[1]!);
			for (const specifier of imports) {
				expect(allowedImports.has(specifier)).toBe(true);
			}
			expect(source).not.toMatch(/from ['"][^'"]*(linkedom|jsdom|stages\/|exporter|extractor|application|session|Defuddle|compat|legacy)/);
			const codeOnly = source
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');
			expect(codeOnly).not.toMatch(/\b(querySelector|querySelectorAll|closest|getElementById|innerHTML|outerHTML|document\b|window\b|globalThis\b)\b/);
		}
		const recoverSource = readFileSync(join(__dirname, '../../src/handlers/code/recover-handler.ts'), 'utf8');
		const recoverImports = [...recoverSource.matchAll(/from '([^']+)';/g)].map(m => m[1]!);
		for (const specifier of recoverImports) {
			expect(allowedRecoverImports.has(specifier)).toBe(true);
		}
		expect(recoverSource).not.toMatch(/from ['"][^'"]*(linkedom|jsdom|stages\/|exporter|extractor|application|session|Defuddle|compat|legacy)/);
		const recoverCodeOnly = recoverSource
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(recoverCodeOnly).not.toMatch(/\b(querySelector|querySelectorAll|closest|getElementById|innerHTML|outerHTML|document\b|window\b|globalThis\b)\b/);
	});

	test('public boundary is fail-closed: handler modules and marker constants stay unexported', () => {
		for (const entry of [publicEntry, publicFullEntry]) {
			expect(Object.hasOwn(entry, 'codeRecoverHandler')).toBe(false);
			expect(Object.hasOwn(entry, 'readCodeEvidence')).toBe(false);
			expect(Object.hasOwn(entry, 'looksLikeCodeElement')).toBe(false);
			expect(Object.hasOwn(entry, 'CODE_STATE_ATTR')).toBe(false);
		}
	});
});

describe('RFC-6201 code recover handler', () => {
	test('deduplicates Prism token spans, retains exact whitespace and special characters, and records evidence', () => {
		const code = element('code', { class: 'language-js' },
			txt('  '), element('span', { class: 'token keyword' }, txt('const')), txt(' x = '),
			element('span', { class: 'token string' }, txt('`<>&`')), txt(';\n\n'));
		const pre = element('pre', { class: 'language-js' }, code);
		const parent = element('figure', {}, element('figcaption', {}, txt('snippet.js')), pre);
		const result = run(pre);
		const output = recovered(parent);
		expect(result).toMatchObject({ status: 'applied', changed: true, diagnostics: [] });
		expect(result.protectedElements?.[0]).toMatchObject({ element: output, reason: 'verbatim' });
		expect(output.attributes).toMatchObject({
			[CODE_STATE_ATTR]: 'recovered', [CODE_LANGUAGE_ATTR]: 'javascript',
			[CODE_CAPTION_ATTR]: 'snippet.js', [CODE_ENGINE_ATTR]: 'prism',
		});
		expect(output.childNodes).toHaveLength(1);
		expect(output.textContent).toBe('  const x = `<>&`;\n\n');
		expect(codeRecoverHandler.applies(output, context)).toBe(false);
		expect(run(output)).toMatchObject({ changed: false, status: 'skipped' });
		expect(parent.childNodes).toHaveLength(2);
	});

	test.each([
		['Pygments', 'lineno'], ['Rouge', 'rouge-gutter'], ['highlight.js', 'hljs-ln-numbers'],
	])('strips %s number gutters without discarding source', (_name, gutterClass) => {
		const pre = element('pre', { class: 'highlight' },
			element('span', { class: gutterClass }, txt('1\n2')),
			element('code', {}, txt('alpha\nbeta\n')));
		const parent = element('div', {}, pre);
		expect(run(pre).status).toBe('applied');
		expect(recovered(parent).textContent).toBe('alpha\nbeta\n');
	});

	test('removes Chroma flex gutter and line chrome but keeps line boundaries', () => {
		const pre = element('pre', { class: 'chroma' },
			element('div', {}, element('span', {}, txt('1')), element('span', {}, txt('a'))),
			element('div', {}, element('span', {}, txt('2')), element('span', {}, txt('b'))));
		const parent = element('div', {}, pre);
		expect(run(pre).status).toBe('applied');
		expect(recovered(parent).textContent).toBe('a\nb\n');
	});

	test('isolates CodeMirror content from toolbar, style, svg, and buttons', () => {
		const wrapper = element('div', { class: 'code-block' },
			element('div', { class: 'toolbar' }, txt('Copy source')),
			element('button', {}, txt('Copy')),
			element('style', {}, txt('body{}')),
			element('svg', {}, txt('icon')),
			element('div', { class: 'cm-editor' },
				element('div', { class: 'cm-content' },
					element('div', { class: 'cm-line' }, txt('let a = 1;')),
					element('div', { class: 'cm-line' }, txt('a++;')))));
		const parent = element('section', {}, wrapper);
		expect(run(wrapper).status).toBe('applied');
		expect(recovered(parent).textContent).toBe('let a = 1;\na++;\n');
	});

	test('does not invent a language and leaves unrelated adjacent code blocks separate', () => {
		const first = element('pre', {}, element('code', {}, txt('one')));
		const second = element('pre', {}, element('code', {}, txt('two')));
		const parent = element('section', {}, first, txt('\n'), second);
		expect(run(first).status).toBe('applied');
		expect(run(second).status).toBe('applied');
		const blocks = parent.childNodes.filter((node): node is DomElement => node.nodeKind === 'element');
		expect(blocks).toHaveLength(2);
		expect(blocks.map(node => node.textContent)).toEqual(['one', 'two']);
		expect(blocks[0]?.attributes[CODE_LANGUAGE_ATTR]).toBeUndefined();
	});

	test('merges explicitly grouped consecutive Verso fragments but not ordinary blocks', () => {
		const first = element('code', { class: 'hl block lean' }, txt('#check Nat'));
		const second = element('code', { class: 'hl block lean' }, txt('#eval 1'));
		const parent = element('section', {}, first, txt('\n'), second);
		expect(run(first).status).toBe('applied');
		expect(run(second).status).toBe('applied');
		const blocks = parent.childNodes.filter((node): node is DomElement => node.nodeKind === 'element');
		expect(blocks).toHaveLength(1);
		expect(blocks[0]?.textContent).toBe('#check Nat\n#eval 1');
	});

	test('keeps oversized input verbatim, marked and protected with a closed diagnostic', () => {
		const pre = element('pre', {}, ...Array.from({ length: MAX_CODE_EVIDENCE_NODES + 1 }, () => element('span', {}, txt('x'))));
		const parent = element('section', {}, pre);
		const result = run(pre);
		expect(result.status).toBe('failed');
		expect(result.diagnostics[0]?.code).toBe('PIPELINE_RECOVER_FAILED');
		expect(parent.childNodes[0]).toBe(pre);
		expect(pre.attributes[CODE_STATE_ATTR]).toBe('fallback');
		expect(result.protectedElements?.[0]).toMatchObject({ element: pre, reason: 'verbatim' });
		expect(codeRecoverHandler.applies(pre, context)).toBe(false);
	});

	test('keeps internal handlers and recovery markers outside public entrypoints', () => {
		for (const entry of [publicEntry, publicFullEntry]) {
			expect(Object.hasOwn(entry, 'codeRecoverHandler')).toBe(false);
			expect(Object.hasOwn(entry, 'CODE_STATE_ATTR')).toBe(false);
		}
	});
});
