import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { normalizeElements } from '../../src/stages/normalize/elements';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const elementsPath = join(srcRoot, 'stages/normalize/elements.ts');

function headingsSource(): string {
	return readFileSync(join(srcRoot, 'stages/normalize/headings.ts'), 'utf8');
}

function imagesSource(): string {
	return readFileSync(join(srcRoot, 'stages/normalize/images.ts'), 'utf8');
}

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize element standardization boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the elements module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function normalizeElements'
		);
		expect(standardizeSource).not.toMatch(/const ELEMENT_STANDARDIZATION_RULES/);
		expect(standardizeSource).toContain(
			"import { normalizeElements } from './elements'"
		);
		const elementsSource = readFileSync(elementsPath, 'utf8');
		expect(elementsSource).toContain('export function normalizeElements');
		expect(elementsSource).toContain('const ELEMENT_STANDARDIZATION_RULES');

		// RFC-6201 batch: the table-specific branches (empty-table removal
		// and single-column layout-table unwrap) moved to the table boundary
		// (src/stages/normalize/tables.ts); normalize must not re-own them.
		expect(elementsSource).not.toContain('isDirectTableChild');
		expect(elementsSource).not.toMatch(/querySelectorAll\('table'\)/);
		expect(elementsSource).not.toContain("querySelector('img, picture, video, audio, iframe, svg, math')");
		const tablesSource = readFileSync(join(srcRoot, 'stages/normalize/tables.ts'), 'utf8');
		expect(tablesSource).toContain('export function standardizeTables');
		expect(tablesSource).toContain('isDirectTableChild');

		// RFC-6201 batch: the LaTeXML equation-table collapse moved to the
		// recover stage (src/stages/recover/math.ts); normalize must not
		// re-own it.
		expect(elementsSource).not.toContain('ltx_equationgroup');
		const recoverMathSource = readFileSync(join(srcRoot, 'stages/recover/math.ts'), 'utf8');
		expect(recoverMathSource).toContain('function descendantElements');
		expect(recoverMathSource).toContain("el.tagName === 'TABLE'");
		expect(recoverMathSource).toContain("el.classList.contains('ltx_equation')");
		expect(recoverMathSource).not.toMatch(/\.\s*querySelectorAll\s*\(/);

		// RFC-6201 batch: the LaTeXML `ltx_note_outer` removal and `ltx_ref`
		// unwrap moved to the footnote family (src/stages/recover/footnotes.ts);
		// normalize must not re-own them.
		expect(elementsSource).not.toContain('ltx_note_outer');
		expect(elementsSource).not.toContain('ltx_ref');
		const recoverFootnotesSource = readFileSync(
			join(srcRoot, 'stages/recover/footnotes.ts'),
			'utf8'
		);
		expect(recoverFootnotesSource).toContain("span.ltx_note_outer");
		expect(recoverFootnotesSource).toContain('a.ltx_ref');

		// RFC-6201 batch: the video `controls` and `lite-youtube` → iframe
		// media branches moved to the media family
		// (src/stages/recover/media.ts); normalize must not re-own them.
		expect(elementsSource).not.toContain('lite-youtube');
		expect(elementsSource).not.toContain('video:not([controls])');
		const recoverMediaSource = readFileSync(join(srcRoot, 'stages/recover/media.ts'), 'utf8');
		expect(recoverMediaSource).toContain('lite-youtube');
		expect(recoverMediaSource).toContain('video:not([controls])');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const normalizeElements\s*=/);
		expect(standardizeSource).not.toContain('normalizeElements = normalizeElements');
	});

	test('fail-closed: no normalize-stage module imports standardize.ts (zero reverse imports)', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(join(srcRoot, 'stages/normalize'))) {
			const text = readFileSync(file, 'utf8');
			if (/from\s+'\.\.\/\.\.\/standardize'/.test(text)) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	// RFC-6201 Story C canonical rename: the legacy dispatch name
	// `standardizeElements` is fully retired from production source —
	// identifiers, step names, and comments alike.
	test('fail-closed: no production src file contains the retired standardizeElements name', () => {
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			const text = readFileSync(file, 'utf8');
			if (text.includes('standardizeElements')) {
				offenders.push(file);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: debug is an explicit parameter, no module-level debug state in elements.ts', () => {
		const elementsSource = readFileSync(elementsPath, 'utf8');
		expect(elementsSource).toContain('debug: boolean = false');
		expect(elementsSource).not.toMatch(/let _debug/);
		expect(elementsSource).toContain('logDebug(debug,');
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/normalizeElements\(element, doc, subProfile\)/);
	});

	test('fail-closed: standardizeContent step name and order unchanged, debug passed explicitly', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('normalizeElements', () => normalizeElements(element, doc, debug, subProfile));"
		);
		// between standardizeHeadings and resolveSvgColors
		const headingsIdx = source.indexOf("step('standardizeHeadings'");
		const elementsIdx = source.indexOf("step('normalizeElements'");
		const svgIdx = source.indexOf("step('resolveSvgColors'");
		expect(headingsIdx).toBeGreaterThan(-1);
		expect(elementsIdx).toBeGreaterThan(headingsIdx);
		expect(svgIdx).toBeGreaterThan(elementsIdx);
		// exactly one step call site
		expect(source.indexOf("step('normalizeElements'", elementsIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof normalizeElements).toBe('function');
	});

	// RFC-6201 batch: the equation-table collapse moved to the recover stage
	// (src/stages/recover/math.ts); behavior coverage lives in
	// tests/contract/math-family-switch.test.ts.
	test('behavior: equation tables without recovered markers are no longer touched by the normalize stage', () => {
		const document = parseDocument(
			'<div id="root"><table class="ltx_equation"><tr><td><p>x</p></td><td><p>y</p></td></tr></table></div>'
		);
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		expect(root.querySelector('table.ltx_equation')).not.toBeNull();
	});

	// RFC-6201 batch: the LaTeXML footnote-mark cleanup (ltx_note_outer
	// removal, ltx_ref unwrap) moved to the recover stage
	// (src/stages/recover/footnotes.ts); behavior coverage lives in
	// tests/contract/footnote-family-latexml-switch.test.ts.
	test('behavior: ltx_note_outer spans and ltx_ref links are no longer touched by the normalize stage', () => {
		const document = parseDocument(
			'<div id="root"><span class="ltx_note_outer">footnotemark: 1</span>' +
				'<a class="ltx_ref" href="#bib"><span class="ltx_text ltx_ref_tag">[1]</span></a></div>'
		);
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		expect(root.querySelector('span.ltx_note_outer')).not.toBeNull();
		expect(root.querySelector('a.ltx_ref')).not.toBeNull();
		expect(root.textContent).toContain('[1]');
	});

	// RFC-6201 batch: the empty-table removal and the single-column
	// layout-table unwrap moved to the table boundary
	// (src/stages/normalize/tables.ts, `standardizeTables`); behavior
	// coverage lives in tests/contract/standardize-tables-normalize-stage.test.ts.
	test('behavior: empty tables are no longer removed by element standardization', () => {
		const document = parseDocument('<div id="root"><table><tr><td></td><td> </td></tr></table></div>');
		normalizeElements(document.getElementById('root')!, document);
		expect(document.querySelector('table')).not.toBeNull();
	});

	test('behavior: single-column layout tables are no longer unwrapped by element standardization', () => {
		const document = parseDocument(
			'<div id="root"><table><tr><td><p>a</p></td></tr><tr><td><p>b</p></td></tr></table></div>'
		);
		normalizeElements(document.getElementById('root')!, document);
		expect(document.querySelector('table')).not.toBeNull();
	});

	// RFC-6201 batch: the video `controls` and `lite-youtube` → iframe
	// media branches moved to the recover stage media family
	// (src/stages/recover/media.ts); behavior coverage lives in
	// tests/contract/media-family-legacy-elements-switch.test.ts.
	test('behavior: video without controls is no longer touched by the normalize stage', () => {
		const document = parseDocument('<div id="root"><video src="a.mp4"></video></div>');
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		expect(root.querySelector('video')!.hasAttribute('controls')).toBe(false);
	});

	test('behavior: lite-youtube elements are no longer touched by the normalize stage', () => {
		const document = parseDocument(
			'<div id="root"><lite-youtube videoid="dQw4w9WgXcQ" videotitle="Rick"></lite-youtube></div>'
		);
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		expect(root.querySelector('iframe')).toBeNull();
		expect(root.querySelector('lite-youtube')).not.toBeNull();
	});

	// RFC-6201 batch: the `code > pre` nesting fix moved to the recover
	// stage (src/stages/recover/code.ts); normalize must not re-own it.
	test('behavior: code > pre nesting is no longer rewritten by the normalize stage', () => {
		const document = parseDocument(
			'<div id="root"><code><pre>let x = 1;</pre></code></div>'
		);
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		expect(root.querySelector('code > pre')).not.toBeNull();
	});

	test('fail-closed: dispatch rule contract is canonical — no dead fastCheck guard, no unread element field, transform is required', () => {
		const blocksSource = readFileSync(join(srcRoot, 'stages/normalize/blocks.ts'), 'utf8');
		const elementsSource = readFileSync(elementsPath, 'utf8');
		// The rule-existence check is the candidate-collection walk itself:
		// the legacy optional `fastCheck` field and its helper are gone.
		expect(blocksSource).not.toContain('fastCheck');
		expect(elementsSource).not.toContain('fastCheck');
		expect(elementsSource).not.toContain('hasMatchingDescendant');
		// The `element` metadata field was set by every rule but read by no
		// consumer; it must not come back.
		expect(blocksSource).not.toMatch(/element:\s*string;/);
		expect(blocksSource).not.toMatch(/^\s*element:\s*'/m);
		expect(headingsSource()).not.toMatch(/^\s*element:\s*'/m);
		expect(imagesSource()).not.toMatch(/^\s*element:\s*'/m);
		// A declared rule always carries a transform: the silent transform-less
		// no-op branch must not reappear in the dispatch loop.
		expect(blocksSource).toMatch(/transform:\s*\(el: Element, doc: Document\) => Element;/);
		expect(elementsSource).not.toMatch(/if\s*\(rule\.transform\)/);
		// Fail-soft selector-error skip semantics stay in the dispatch loop.
		expect(elementsSource).toContain('collectMatchingDescendants(element, rule.selector)');
	});

	test('behavior: rules run in declared order over the pre-transform snapshot (picture before lazy img)', () => {
		const document = parseDocument(
			'<div id="root"><picture><source srcset="a-800.jpg 800w, a-400.jpg 400w"><img class="lazy" src="a-400.jpg" alt=""></picture></div>'
		);
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		const img = root.querySelector('img');
		expect(img).not.toBeNull();
		// picture rule promoted the best srcset, then the lazy rule cleaned
		// the class/token attributes — later rules see earlier transforms.
		expect(img!.getAttribute('srcset')).toBe('a-800.jpg 800w, a-400.jpg 400w');
		expect(img!.classList.contains('lazy')).toBe(false);
		expect(root.querySelector('source')).toBeNull();
	});

	test('behavior: standardization rules are wired (heading rule from blocks/headings module)', () => {
		const document = parseDocument('<div id="root"><div style="font-weight:bold">big</div></div>');
		const root = document.getElementById('root')!;
		normalizeElements(root, document);
		// blockRules/headingRules wiring: the rule loop must have run without
		// throwing on :has()-style selectors in this DOM.
		expect(root.textContent).toContain('big');
	});
});
