import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverCodeFamily } from '../../src/stages/recover/code';
import { parseDocument } from '../helpers';

const codePath = join(__dirname, '../../src/stages/recover/code.ts');

describe('RFC-6201 Story C - code recover local traversal contract', () => {
	test('fail-closed: code recovery uses local descendant snapshots', () => {
		const source = readFileSync(codePath, 'utf8');
		expect(source).toContain('function descendantElements');
		expect(source).toContain('function nestedPreElements');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelectorAll\s*\(/);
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

	test('maps recovered language markers from nested descendants', () => {
		const document = parseDocument(
			'<div id="root"><article><pre data-defuddle-code="recovered" data-defuddle-code-language="rust"><code>fn main() {}</code></pre></article></div>',
		);
		const root = document.getElementById('root')!;
		recoverCodeFamily(root, document);

		const code = root.querySelector('pre code')!;
		expect(code.getAttribute('data-lang')).toBe('rust');
		expect(code.getAttribute('class')).not.toBeNull();
	});
});
