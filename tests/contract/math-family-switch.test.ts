import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Defuddle } from '../helpers/legacy-defuddle';
import { Defuddle as DefuddleClass } from '../helpers/legacy-facade';
import { recoverMathFamily } from '../../src/stages/recover/math';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';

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

async function parseWithDefuddle(name: string, markdown = false): Promise<string> {
	const document = parseDocument(fixture(name));
	const response = await Defuddle(document, 'https://example.test/math', {
		contentSelector: 'article, main, body',
		removeHiddenElements: false,
		removeLowScoring: false,
		removeContentPatterns: false,
		removeSmallImages: false,
		markdown,
	});
	return response.content;
}

/**
 * RFC-6101 Story C: `$$` math is an exact capability of the Obsidian
 * exporter, not of CommonMark/GFM (they degrade math to raw HTML). Math
 * markdown assertions render through the obsidian format.
 */
async function parseWithObsidianMarkdown(name: string): Promise<string> {
	const document = parseDocument(fixture(name));
	const response = await new DefuddleClass(document, {
		contentSelector: 'article, main, body',
		removeHiddenElements: false,
		removeLowScoring: false,
		removeContentPatterns: false,
		removeSmallImages: false,
		url: 'https://example.test/math',
	}).parseAsync();
	const built = buildValidatedContentProfile(document, response.content);
	if (built.status !== 'success') throw new Error('math fixture failed profile validation');
	const outcome = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, built.profile, 'obsidian');
	if (outcome.status === 'failure') throw new Error('math fixture export failed');
	return outcome.output;
}

describe('RFC-4402 Story C math family switch', () => {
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

	test('deduplicates engine DOM and preserves a single semantic payload', () => {
		const { document } = recoverFixture('math--katex.html');
		expect(document.querySelectorAll('.katex, .katex-mathml, .katex-html').length).toBe(0);
		expect(document.querySelectorAll('[data-defuddle-math="recovered"]').length).toBeGreaterThan(0);
		expect(document.querySelectorAll('[data-defuddle-math="recovered"] [data-defuddle-math]').length).toBe(0);

		const { document: mathJax } = recoverFixture('math--mathjax.html');
		expect(mathJax.querySelectorAll('mjx-container, mjx-assistive-mml, .MathJax').length).toBe(0);
		expect(mathJax.querySelectorAll('[data-defuddle-math="recovered"]').length).toBeGreaterThan(0);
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

	test('wires recovery before hidden removal and exports only normalized math markers', async () => {
		const html = await parseWithDefuddle('math--katex.html');
		expect(html).toContain('data-defuddle-math="recovered"');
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
