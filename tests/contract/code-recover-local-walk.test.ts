import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverCodeFamily } from '../../src/stages/recover/code';
import { parseDocument } from '../helpers';

const codePath = join(__dirname, '../../src/stages/recover/code.ts');

describe('RFC-6201 Story C - code recover local traversal contract', () => {
	test('fail-closed: code recovery uses local traversal instead of selector scans', () => {
		const source = readFileSync(codePath, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(source).toContain('function descendantElements');
		expect(source).toContain('function nestedPreElements');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelector(?:All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('preserves root exclusion for code > pre repair', () => {
		const document = parseDocument('<pre><code>root</code></pre>');
		const root = document.querySelector('pre')!;
		recoverCodeFamily(root, document);
		expect(root.querySelector('code')).not.toBeNull();
	});

	test('repairs nested code > pre and remains idempotent', () => {
		const document = parseDocument(
			'<div id="root"><section><code><pre><code class="language-ts">const x = 1;</code></pre></code></section></div>',
		);
		const root = document.getElementById('root')!;
		const first = recoverCodeFamily(root, document);
		const before = root.innerHTML;
		const second = recoverCodeFamily(root, document);

		expect(root.querySelector('code > pre')).toBeNull();
		expect(root.querySelector('pre[data-defuddle-code="recovered"]')).not.toBeNull();
		expect(first.processedCount).toBeGreaterThanOrEqual(1);
		expect(second.processedCount).toBe(0);
		expect(root.innerHTML).toBe(before);
	});

	test('does not recover a nested block already owned by a protected code ancestor', () => {
		const document = parseDocument(
			'<div id="root"><section data-defuddle-code="fallback"><pre class="language-js"><code>const x = 1;</code></pre></section></div>',
		);
		const root = document.getElementById('root')!;
		const nested = root.querySelector('pre')!;

		const stats = recoverCodeFamily(root, document);

		expect(stats.processedCount).toBe(0);
		expect(nested.getAttribute('data-defuddle-code')).toBeNull();
		expect(nested.querySelector('code')?.textContent).toBe('const x = 1;');
	});

	test('preserves the no-parent candidate guard for a detached root', () => {
		const document = parseDocument('<!doctype html><html><body></body></html>');
		const root = document.createElement('pre');
		root.className = 'language-ts';
		root.appendChild(document.createElement('code'));

		const stats = recoverCodeFamily(root, document);

		expect(stats.processedCount).toBe(0);
		expect(root.getAttribute('data-defuddle-code')).toBeNull();
	});

	test('maps recovered language markers from nested descendants', () => {
		const document = parseDocument(
			'<div id="root"><article><pre data-defuddle-code="recovered" data-defuddle-code-language="rust"><span><code id="first">fn main() {}</code></span><code id="second">fn other() {}</code></pre></article></div>',
		);
		const root = document.getElementById('root')!;
		recoverCodeFamily(root, document);

		const firstCode = root.querySelector('#first')!;
		const secondCode = root.querySelector('#second')!;
		expect(firstCode.getAttribute('data-lang')).toBe('rust');
		expect(firstCode.getAttribute('class')).not.toBeNull();
	});
});

describe('RFC-6201 Story C - code recover fail-closed/behavior contract', () => {
	test('never recovers inside template subtrees', () => {
		const document = parseDocument(
			'<div id="root"><template><pre class="language-js"><code>const x = 1;</code></pre></template></div>',
		);
		const root = document.getElementById('root')!;
		const template = root.querySelector('template')!;
		const pre =
			template.content?.querySelector?.('pre') ??
			([...template.childNodes].find(n => n.nodeType === 1) as Element | undefined) ??
			null;

		const stats = recoverCodeFamily(root, document);

		expect(stats.processedCount).toBe(0);
		expect(root.querySelector('[data-defuddle-code]')).toBeNull();
		expect(pre?.getAttribute('data-defuddle-code')).toBeNull();
	});

	test('never overwrites existing data-lang or class on the canonical code child', () => {
		const document = parseDocument(
			'<div id="root"><pre data-defuddle-code="recovered" data-defuddle-code-language="go"><code data-lang="python" class="keep">x</code></pre></div>',
		);
		const root = document.getElementById('root')!;
		recoverCodeFamily(root, document);

		const code = root.querySelector('code')!;
		expect(code.getAttribute('data-lang')).toBe('python');
		expect(code.getAttribute('class')).toBe('keep');
	});

	test('is total: malformed or empty inputs never throw', () => {
		const document = parseDocument('<!doctype html><html><body><div id="root"></div></body></html>');
		const root = document.getElementById('root')!;
		expect(() => recoverCodeFamily(root, document)).not.toThrow();
		expect(() => recoverCodeFamily(document.createElement('div'), document)).not.toThrow();
		const empty = document.createElement('pre');
		document.body.appendChild(empty);
		expect(() => recoverCodeFamily(empty, document)).not.toThrow();
	});

	test('detached candidates folded into an earlier recovery are skipped', () => {
		const document = parseDocument(
			'<div id="root"><article><figure><pre class="language-ts highlight"><code>const a = 1;</code></pre></figure><figure><pre class="language-ts"><code>const b = 2;</code></pre></figure></article></div>',
		);
		const root = document.getElementById('root')!;
		const stats = recoverCodeFamily(root, document);
		expect(stats.processedCount).toBeGreaterThanOrEqual(1);
		expect(root.querySelectorAll('pre[data-defuddle-code]')).not.toHaveLength(0);
	});
});
