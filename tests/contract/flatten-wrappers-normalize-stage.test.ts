import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { flattenWrapperElements } from '../../src/stages/normalize/flatten';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const flattenPath = join(srcRoot, 'stages/normalize/flatten.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize wrapper-flatten boundary contract', () => {
	test('fail-closed: function ownership lives in the flatten module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function flattenWrapperElements'
		);
		expect(standardizeSource, 'normalize/stage.ts still defines the helper bodies').not.toContain(
			'function hasDirectInlineContent'
		);
		expect(standardizeSource).not.toMatch(/const (shouldPreserveElement|isWrapperElement|processElement|processTopLevelElements|processRemainingElements|finalCleanup)\s*=/);
		expect(standardizeSource).toContain(
			"import { flattenWrapperElements } from './flatten'"
		);

		const flattenSource = readFileSync(flattenPath, 'utf8');
		expect(flattenSource).toContain('export function flattenWrapperElements');
		expect(flattenSource).toContain('hasDirectInlineContent');
		expect(flattenSource).toContain('shouldPreserveElement');
		expect(flattenSource).toContain('isWrapperElement');
		expect(flattenSource).toContain('processElement');
		expect(flattenSource).toContain('processTopLevelElements');
		expect(flattenSource).toContain('processRemainingElements');
		expect(flattenSource).toContain('finalCleanup');
		// Boundary migration only: the private helpers stay private.
		expect(flattenSource).not.toMatch(/export (const|function) (hasDirectInlineContent|shouldPreserveElement|isWrapperElement|processElement|processTopLevelElements|processRemainingElements|finalCleanup)/);
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const flattenWrapperElements\s*=/);
		expect(standardizeSource).not.toMatch(/const \w+\s*=\s*flattenWrapperElements/);
		expect(standardizeSource).not.toContain('flattenWrapperElements = flattenWrapperElements');
	});

	test('fail-closed: flatten.ts uses no selector-engine queries anywhere in the module', () => {
		const flattenSource = readFileSync(flattenPath, 'utf8');
		expect(flattenSource).not.toMatch(/\.closest\(/);
		expect(flattenSource).not.toMatch(/querySelector(?:All)?\(/);
		expect(flattenSource).not.toMatch(/getElementsByTagName|getElementsByClassName/);
		// Root-scoped traversal is explicit local recursion.
		expect(flattenSource).toContain('collectBlockElementsDeepestFirst(');
		expect(flattenSource).toContain('hasCalloutAncestorWithinRoot(');
	});

	test('fail-closed: flatten.ts imports only shared constants/utils (no runtime, dispatch, or selector engine)', () => {
		const flattenSource = readFileSync(flattenPath, 'utf8');
		const imports = Array.from(flattenSource.matchAll(/import[\s\S]*?from\s+'([^']+)'/g)).map(m => m[1]!);
		expect(imports.every(specifier => specifier.startsWith('../../'))).toBe(true);
		expect(imports.join(' ')).not.toMatch(/runtime|dispatch|selector|engine/);
	});

	test('fail-closed: remaining wrapper passes use explicit local collection', () => {
		const flattenSource = readFileSync(flattenPath, 'utf8');
		expect(flattenSource).not.toContain('element.querySelectorAll(BLOCK_ELEMENTS_SELECTOR)');
		expect(flattenSource).toContain('collectBlockElementsDeepestFirst');
		expect(flattenSource).toContain('collectBlockElements');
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

	test('fail-closed: flatten.ts dependencies point inward (constants/utils only, no stage imports above normalize)', () => {
		const flattenSource = readFileSync(flattenPath, 'utf8');
		const imports = Array.from(flattenSource.matchAll(/from\s+'([^']+)'/g)).map(m => m[1]!);
		expect(imports.length).toBeGreaterThan(0);
		for (const specifier of imports) {
			expect(
				specifier.startsWith('./') ||
				specifier.startsWith('../') ||
				!specifier.startsWith('.'),
				`unexpected import ${specifier}`
			).toBe(true);
			// No import reaches outside the normalize stage / shared utilities.
			expect(specifier, `reverse or cross import ${specifier}`).not.toContain('standardize');
			expect(specifier).not.toMatch(/\.\.\/\.\.\/\.\.\//);
		}
	});

	test('fail-closed: both call steps keep their names, order, and the same migrated function', () => {
		const source = readFileSync(standardizePath, 'utf8');
		const stepCalls = source.match(
			/step\('flattenWrapperElements\[\d\]', \(\) => flattenWrapperElements\(element, doc, debug\)\);/g
		);
		expect(stepCalls).toEqual([
			"step('flattenWrapperElements[1]', () => flattenWrapperElements(element, doc, debug));",
			"step('flattenWrapperElements[2]', () => flattenWrapperElements(element, doc, debug));"
		]);
		// [1] sits between unwrapLayoutTables and removePermalinkAnchors;
		// [2] sits between removeOrphanedDividers[1] and removeOrphanedDividers[2].
		const first = source.indexOf("step('flattenWrapperElements[1]'");
		const second = source.indexOf("step('flattenWrapperElements[2]'");
		expect(source.indexOf("step('unwrapLayoutTables'")).toBeLessThan(first);
		expect(source.indexOf("step('removePermalinkAnchors'")).toBeGreaterThan(first);
		expect(source.indexOf("step('removeOrphanedDividers[1]'")).toBeLessThan(second);
		expect(source.indexOf("step('removeOrphanedDividers[2]'")).toBeGreaterThan(second);
		expect(first).toBeLessThan(second);
	});

	test('fail-closed: debug is an explicit parameter, not the pipeline module-level _debug flag', () => {
		const flattenSource = readFileSync(flattenPath, 'utf8');
		expect(flattenSource).not.toMatch(/logDebug\(_debug/);
		expect(flattenSource).not.toMatch(/\b_debug\s*=/);
		expect(flattenSource).toContain('export function flattenWrapperElements(element: Element, doc: Document, debug: boolean = false)');
		expect(flattenSource).toContain('logDebug(debug,');
	});

	test('the module exports the real function', () => {
		expect(typeof flattenWrapperElements).toBe('function');
	});

	test('behavior: a block-only wrapper div is flattened away', () => {
		const document = parseDocument(
			'<div id="root"><div class="wrapper"><p>a</p><p>b</p></div></div>'
		);
		const root = document.getElementById('root')!;
		flattenWrapperElements(root, document);
		expect(Array.from(root.children).map(c => c.tagName)).toEqual(['P', 'P']);
		expect(root.textContent).toContain('a');
		expect(root.textContent).toContain('b');
		expect(root.querySelector('.wrapper')).toBeNull();
	});

	test('behavior: a div with only text/inline content is converted to a paragraph, not dropped', () => {
		const document = parseDocument(
			'<div id="root"><div>some text <em>emphasis</em> and more</div></div>'
		);
		const root = document.getElementById('root')!;
		flattenWrapperElements(root, document);
		const p = root.querySelector('p');
		expect(p).not.toBeNull();
		expect(p!.textContent!.trim()).toBe('some text emphasis and more');
		expect(p!.querySelector('em')).not.toBeNull();
	});

	test('behavior: preserved tags, semantic roles, and semantic classes are not unwrapped', () => {
		const document = parseDocument(
			'<div id="root">' +
				'<div><table><tbody><tr><td>cell</td></tr></tbody></table></div>' +
				'<div><ul><li>item</li></ul></div>' +
				'<div role="main"><p>main role</p><h2>heading</h2></div>' +
				'<div class="footnote-ref"><p>footnote class</p><h3>f</h3></div>' +
				'<div data-callout="note"><p>callout</p><h4>c</h4></div>' +
				'</div>'
		);
		const root = document.getElementById('root')!;
		flattenWrapperElements(root, document);
		expect(root.querySelector('table')).not.toBeNull();
		expect(root.querySelector('ul')).not.toBeNull();
		expect(root.querySelector('li')).not.toBeNull();
		expect(root.querySelector('[role="main"]')).not.toBeNull();
		expect(root.querySelector('[data-callout]')).not.toBeNull();
		// The semantic-class wrapper keeps its class-bearing structure content;
		// the paragraph inside survives either way.
		expect(root.textContent).toContain('main role');
		expect(root.textContent).toContain('footnote class');
		expect(root.textContent).toContain('callout');
	});

	test('behavior: deeply nested wrappers collapse to their content', () => {
		const document = parseDocument(
			'<div id="root"><div class="outer"><div class="inner"><div class="core"><p>deep</p></div></div></div></div>'
		);
		const root = document.getElementById('root')!;
		flattenWrapperElements(root, document);
		expect(root.querySelector('.outer')).toBeNull();
		expect(root.querySelector('.inner')).toBeNull();
		expect(root.querySelector('.core')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('deep');
	});

	test('behavior: empty wrappers are removed and already-flat content is a no-op', () => {
		const empty = parseDocument('<div id="root"><div></div><section></section><p>keep</p></div>');
		const emptyRoot = empty.getElementById('root')!;
		flattenWrapperElements(emptyRoot, empty);
		expect(emptyRoot.querySelector('div')).toBeNull();
		expect(emptyRoot.querySelector('section')).toBeNull();
		expect(emptyRoot.children).toHaveLength(1);
		expect(emptyRoot.children[0]!.tagName).toBe('P');

		const flat = parseDocument('<div id="root"><p>one</p><h2>two</h2></div>');
		const flatRoot = flat.getElementById('root')!;
		const before = flatRoot.innerHTML;
		flattenWrapperElements(flatRoot, flat);
		expect(flatRoot.innerHTML).toBe(before);
	});
});
