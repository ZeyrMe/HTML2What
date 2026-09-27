import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { recoverMathFamily } from '../../src/stages/recover/math';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { parseDocument } from '../helpers';
import { read, exportDocument } from '../../src/node';

const ROOT = __dirname.replace(/\/tests\/contract$/, '');
const FIXTURES = [
	'math--katex.html',
	'math--katex-centraliser.html',
	'math--katex-data-math.html',
	'math--mathjax.html',
	'math--mathjax-chtml-no-assistive.html',
	'math--mathjax-svg.html',
	'math--mathjax-tagged-equation.html',
	'math--mathjax-tex-scripts.html',
	'math--raw-latex.html',
	'math--wikipedia-mathml.html',
	'math--equation-table-mathml.html',
	'math--temml.html',
	'math--latex-image-services.html',
	'math--small-equation-image.html',
] as const;

function fixture(name: string): string {
	return readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8');
}

function recoverFixture(name: string): { document: Document; processed: number } {
	const document = parseDocument(fixture(name));
	const root = document.body ?? document.documentElement;
	const first = recoverMathFamily(root, document);
	return { document, processed: first.processedCount };
}

async function parseWithCanonicalHtml(name: string): Promise<string> {
	const result = await read(fixture(name), { url: 'https://example.test/math' });
	if (result.status !== 'success') throw new Error(result.error.message);
	const exported = exportDocument(result.profile, { format: 'html' });
	if (exported.status === 'failure') throw new Error(exported.error.message);
	return exported.output;
}

/**
 * RFC-6101 Story C: `$$` math is an exact capability of the Obsidian
 * exporter, not of CommonMark/GFM (they degrade math to raw HTML). Math
 * markdown assertions render through the obsidian format.
 */
async function parseWithObsidianMarkdown(name: string): Promise<string> {
	const result = await read(fixture(name), { url: 'https://example.test/math' });
	if (result.status !== 'success') throw new Error(result.error.message);
	const outcome = exportDocument(result.profile, { format: 'obsidian' });
	if (outcome.status === 'failure') throw new Error(outcome.error.message);
	return outcome.output;
}

describe('RFC-6201 math family recover contract', () => {
	test('recovers all manifest fixtures in place and is idempotent', () => {
		for (const name of FIXTURES) {
			const { document, processed } = recoverFixture(name);
			expect(processed, name).toBeGreaterThan(0);
			const marked = document.querySelectorAll('[data-defuddle-math]');
			expect(marked.length, name).toBeGreaterThan(0);
			expect(document.querySelectorAll('[data-defuddle-math="recovered"]').length, name).toBeGreaterThan(0);

			const before = document.body?.innerHTML ?? document.documentElement.innerHTML;
			const second = recoverMathFamily(document.body ?? document.documentElement, document);
			expect(second.processedCount, name).toBe(0);
			expect(document.body?.innerHTML ?? document.documentElement.innerHTML, name).toBe(before);
		}
	});

	test('collapses LaTeXML equation tables with recovered markers into display-block markers', () => {
		const document = parseDocument(
			'<div id="root"><table class="ltx_equation"><tr><td>' +
				'<span data-defuddle-math="recovered">E=mc^2</span></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverMathFamily(root, document);
		expect(stats.processedCount).toBeGreaterThan(0);
		expect(root.querySelector('table')).toBeNull();
		const marker = root.querySelector('[data-defuddle-math="recovered"]');
		expect(marker).not.toBeNull();
		expect(marker!.getAttribute('data-defuddle-math-display')).toBe('block');

		// Idempotent: a second pass reports zero and mutates nothing.
		const before = root.innerHTML;
		const second = recoverMathFamily(root, document);
		expect(second.processedCount).toBe(0);
		expect(root.innerHTML).toBe(before);
	});

	test('keeps LaTeXML equation tables without recovered markers', () => {
		const document = parseDocument(
			'<div id="root"><table class="ltx_equation"><tr><td><p>x</p></td><td><p>y</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverMathFamily(root, document);
		expect(stats.processedCount).toBe(0);
		expect(root.querySelector('table.ltx_equation')).not.toBeNull();
	});

	test('deduplicates engine DOM and preserves a single semantic payload', () => {
		const { document } = recoverFixture('math--katex.html');
		expect(document.querySelectorAll('.katex, .katex-mathml, .katex-html').length).toBe(0);
		expect(document.querySelectorAll('[data-defuddle-math="recovered"]').length).toBeGreaterThan(0);
		expect(document.querySelectorAll('[data-defuddle-math="recovered"] [data-defuddle-math]').length).toBe(0);

		const { document: mathJax } = recoverFixture('math--mathjax.html');
		expect(mathJax.querySelectorAll('mjx-container, mjx-assistive-mml, .MathJax').length).toBe(0);
		expect(mathJax.querySelectorAll('[data-defuddle-math="recovered"]').length).toBeGreaterThan(0);
	});

	test('collapses nested ltx_equationgroup equation tables to their recovered markers', () => {
		const { document, processed } = recoverFixture('math--equation-table-mathml.html');
		expect(processed).toBeGreaterThan(0);
		// Every ltx_equation / ltx_equationgroup wrapper is gone; the markers
		// remain, marked as display-block equations.
		expect(document.querySelectorAll('table.ltx_equation, table.ltx_eqn_table, table.ltx_equationgroup').length).toBe(0);
		const markers = document.querySelectorAll('[data-defuddle-math="recovered"]');
		expect(markers.length).toBeGreaterThan(0);
		for (const marker of Array.from(markers)) {
			expect(marker.getAttribute('data-defuddle-math-display')).toBe('block');
		}
	});

	test('keeps image formulas as fallback when source recovery is unavailable', () => {
		const document = parseLinkedomHTML('<!doctype html><html><body><img src="https://example.test/render?latex=%E0%A4%A"></body></html>');
		recoverMathFamily(document.body, document);
		const images = document.querySelectorAll('img[data-defuddle-math="fallback-image"]');
		expect(images.length).toBeGreaterThan(0);
		expect(images[0]?.getAttribute('src')).toContain('render?latex=');
	});

	test('recovers a candidate when the selected root is the math element itself', () => {
		const document = parseLinkedomHTML('<!doctype html><html><body><math display="block"><annotation encoding="application/x-tex">x^2</annotation></math></body></html>');
		const math = document.querySelector('math');
		if (!math) throw new Error('math root missing');
		const result = recoverMathFamily(math, document);
		expect(result.processedCount).toBe(1);
		const marker = document.querySelector('[data-defuddle-math="recovered"]');
		expect(marker?.getAttribute('data-defuddle-math-format')).toBe('mathml');
		expect(marker?.textContent).toContain('<annotation encoding="application/x-tex">x^2</annotation>');
	});

	test('wires recovery before hidden removal and exports canonical math nodes', async () => {
		const html = await parseWithCanonicalHtml('math--katex.html');
		expect(html).toContain('<math');
		expect(html).not.toMatch(/class="(?:[^" ]+ )?(?:katex|katex-mathml|katex-html)/i);
		expect(html).not.toMatch(/<mjx-|class="[^"]*MathJax/i);

		const markdown = await parseWithObsidianMarkdown('math--katex.html');
		expect(markdown).toMatch(/\$\$[\s\S]*\\frac/);
		expect(markdown).not.toMatch(/katex-mathml|katex-html|MathJax_SVG|mjx-/i);
	});

	test('exports formula-only image paragraphs as display math', async () => {
		const markdown = await parseWithObsidianMarkdown('math--small-equation-image.html');
		expect(markdown).toContain('$$\n\\operatorname{fn}(x,y) = \\exp(x) - \\log(y)\n$$');
		expect(markdown).toContain('$$\n\\begin{align*} \\exp(z)');
	});

	test('keeps the exporters independent from engine-specific DOM recovery', () => {
		// RFC-6101 Story C: the legacy renderer (`src/markdown.ts`) is deleted;
		// the Profile renderers under `src/exporters/` are DOM-free by gate.
		const registry = readFileSync(`${ROOT}/src/exporters/registry.ts`, 'utf8');
		expect(registry).not.toMatch(/querySelector(?:All)?\([^)]*katex/i);
		expect(registry).not.toMatch(/querySelector(?:All)?\([^)]*MathJax/i);
		expect(registry).not.toMatch(/querySelector(?:All)?\([^)]*mjx-/i);
	});
});
