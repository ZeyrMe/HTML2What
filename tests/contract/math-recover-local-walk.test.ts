import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { recoverMathFamily } from '../../src/stages/recover/math';
import { parseDocument } from '../helpers';

const mathPath = join(__dirname, '../../src/stages/recover/math.ts');

describe('RFC-6201 Story C - math recover local traversal contract', () => {
	test('fail-closed: math recovery uses local traversal for selectors and guards', () => {
		const source = readFileSync(mathPath, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/^\s*\/\/.*$/gm, '');
		expect(source).toContain('function descendantElements');
		expect(source).toContain('childNodes');
		expect(source).not.toMatch(/\.\s*querySelector(?:All)?\s*\(/);
		expect(source).not.toMatch(/\.\s*closest\s*\(/);
	});

	test('keeps math inside pre/code ancestors untouched while recovering a sibling', () => {
		const document = parseDocument(
			'<div id="root"><pre><math><mi>verbatim pre</mi></math></pre>' +
				'<code><span><math><mi>verbatim code</mi></math></span></code>' +
				'<p><math display="block"><annotation encoding="application/x-tex">x^2</annotation></math></p></div>',
		);
		const root = document.getElementById('root')!;

		recoverMathFamily(root, document);

		const protectedMath = root.querySelectorAll('pre math, code math');
		expect(protectedMath).toHaveLength(2);
		for (const math of protectedMath) {
			expect(math.getAttribute('data-defuddle-math')).toBeNull();
		}
		expect(root.querySelector('p [data-defuddle-math="recovered"]')).not.toBeNull();
	});

	test('preserves root exclusion for equation-table collapse', () => {
		const document = parseDocument(
			'<table class="ltx_equation"><tr><td>' +
				'<span data-defuddle-math="recovered">root</span></td></tr></table>',
		);
		const root = document.querySelector('table')!;
		recoverMathFamily(root, document);
		expect(root.parentNode).not.toBeNull();
		expect(root.querySelector('[data-defuddle-math="recovered"]')).not.toBeNull();
	});

	test('walks nested equation tables and markers in document order', () => {
		const document = parseDocument(
			'<div id="root"><section><table class="ltx_equation"><tr><td>' +
				'<span data-defuddle-math="recovered">first</span></td></tr></table></section>' +
			'<table class="ltx_eqn_table"><tr><td><div><span data-defuddle-math="recovered">second</span></div>' +
				'</td></tr></table></div>',
		);
		const root = document.getElementById('root')!;
		const stats = recoverMathFamily(root, document);

		expect(stats.processedCount).toBe(2);
		expect(root.querySelectorAll('table.ltx_equation, table.ltx_eqn_table')).toHaveLength(0);
		expect(Array.from(root.querySelectorAll('[data-defuddle-math="recovered"]')).map(node => node.textContent))
			.toEqual(['first', 'second']);
		expect(Array.from(root.querySelectorAll('[data-defuddle-math="recovered"]'))
			.every(node => node.getAttribute('data-defuddle-math-display') === 'block')).toBe(true);
	});

	test('remains idempotent after local equation-table collapse', () => {
		const document = parseDocument(
			'<div id="root"><div><table class="ltx_equationgroup"><tr><td>' +
				'<span data-defuddle-math="recovered">x</span></td></tr></table></div></div>',
		);
		const root = document.getElementById('root')!;
		recoverMathFamily(root, document);
		const before = root.innerHTML;
		const second = recoverMathFamily(root, document);

		expect(second.processedCount).toBe(0);
		expect(root.innerHTML).toBe(before);
	});
});
