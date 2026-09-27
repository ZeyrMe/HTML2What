import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { convertDataAsSpans, convertBlockSpans } from '../../src/stages/normalize/spans';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const spansPath = join(srcRoot, 'stages/normalize/spans.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize span conversion boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the spans module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function convertDataAsSpans'
		);
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function convertBlockSpans'
		);
		expect(standardizeSource).not.toContain('DATA_AS_ALLOWED');
		expect(standardizeSource).toContain("} from './spans'");
		expect(standardizeSource).toContain('convertDataAsSpans');
		expect(standardizeSource).toContain('convertBlockSpans');
		const spansSource = readFileSync(spansPath, 'utf8');
		expect(spansSource).toContain('export function convertDataAsSpans');
		expect(spansSource).toContain('export function convertBlockSpans');
		expect(spansSource).toContain("DATA_AS_ALLOWED = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote'])");
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const convertDataAsSpans\s*=/);
		expect(standardizeSource).not.toMatch(/const convertBlockSpans\s*=/);
		expect(standardizeSource).not.toContain('convertDataAsSpans = convertDataAsSpans');
		expect(standardizeSource).not.toContain('convertBlockSpans = convertBlockSpans');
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

	test('fail-closed: module import surface is DOM-utility only (no runtime/dispatch/selector-engine/adapter deps)', () => {
		const source = readFileSync(spansPath, 'utf8');
		const imports = Array.from(source.matchAll(/from\s+'([^']+)'/g), m => m[1] as string);
		expect(imports.length).toBeGreaterThan(0);
		for (const specifier of imports) {
			expect(specifier.startsWith('../../utils'), `unexpected import: ${specifier}`).toBe(true);
		}
		expect(source).not.toContain('querySelectorAll');
		expect(source).not.toContain('dom-adapter');
		expect(source).not.toContain('dispatch');
	});

	test('fail-closed: span conversions use explicit local recursion instead of root selector scans', () => {
		const source = readFileSync(spansPath, 'utf8');
		expect(source).not.toContain("querySelectorAll('span[data-as]')");
		expect(source).not.toContain("querySelectorAll('span[class*=");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+collect|const\s+collect/);
	});

	test('fail-closed: standardizeContent passes debug explicitly, step names and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('convertDataAsSpans', () => convertDataAsSpans(element, doc, debug));"
		);
		expect(source).toContain(
			"step('convertBlockSpans', () => convertBlockSpans(element, doc, debug));"
		);
		// non-debug branch: after replaceCustomElements, before unwrapLayoutTables
		const replaceIdx = source.indexOf("step('replaceCustomElements'");
		const dataSpansIdx = source.indexOf("step('convertDataAsSpans'");
		const blockSpansIdx = source.indexOf("step('convertBlockSpans'");
		const layoutTablesIdx = source.indexOf("step('unwrapLayoutTables'");
		expect(replaceIdx).toBeGreaterThan(-1);
		expect(dataSpansIdx).toBeGreaterThan(replaceIdx);
		expect(blockSpansIdx).toBeGreaterThan(dataSpansIdx);
		expect(layoutTablesIdx).toBeGreaterThan(blockSpansIdx);
		// exactly one step call site each (the non-debug branch only)
		expect(source.indexOf("step('convertDataAsSpans'", dataSpansIdx + 1)).toBe(-1);
		expect(source.indexOf("step('convertBlockSpans'", blockSpansIdx + 1)).toBe(-1);
	});

	test('the module exports the real functions', () => {
		expect(typeof convertDataAsSpans).toBe('function');
		expect(typeof convertBlockSpans).toBe('function');
	});

	test('behavior: data-as spans convert to the real allowed element', () => {
		const document = parseDocument(
			'<div id="root"><span data-as="p">A</span><span data-as="h2">B</span><span data-as="blockquote">C</span><span data-as="li">D</span></div>'
		);
		const root = document.getElementById('root')!;
		convertDataAsSpans(root, document);
		expect(root.querySelectorAll('p, h2, blockquote, li')).toHaveLength(4);
		expect(root.querySelector('span')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('A');
		expect(root.querySelector('h2')!.textContent).toBe('B');
	});

	test('behavior: the injected roots themselves are preserved', () => {
		const dataDocument = parseDocument('<span id="data-root" data-as="p">root</span>');
		const dataRoot = dataDocument.getElementById('data-root')!;
		convertDataAsSpans(dataRoot, dataDocument);
		expect(dataRoot.isConnected).toBe(true);
		expect(dataRoot.tagName.toLowerCase()).toBe('span');

		const blockDocument = parseDocument('<span id="block-root" class="block">root</span>');
		const blockRoot = blockDocument.getElementById('block-root')!;
		convertBlockSpans(blockRoot, blockDocument);
		expect(blockRoot.isConnected).toBe(true);
		expect(blockRoot.tagName.toLowerCase()).toBe('span');
	});

	test('behavior: data-as target is matched case-insensitively', () => {
		const document = parseDocument('<div id="root"><span data-as="P">x</span></div>');
		const root = document.getElementById('root')!;
		convertDataAsSpans(root, document);
		expect(root.querySelector('p')).not.toBeNull();
	});

	test('fail-closed: unsupported data-as targets are left untouched', () => {
		const document = parseDocument(
			'<div id="root"><span data-as="div">a</span><span data-as="script">b</span><span data-as="table">c</span><span data-as="">d</span></div>'
		);
		const root = document.getElementById('root')!;
		convertDataAsSpans(root, document);
		expect(root.querySelectorAll('span')).toHaveLength(4);
		expect(root.querySelector('div')).toBeNull();
		expect(root.querySelector('script')).toBeNull();
	});

	test('behavior: data-as conversion moves children but not span attributes', () => {
		const document = parseDocument(
			'<div id="root"><span data-as="p" class="x" id="keep-out"><em>inner</em> tail</span></div>'
		);
		const root = document.getElementById('root')!;
		convertDataAsSpans(root, document);
		const p = root.querySelector('p')!;
		expect(p.hasAttribute('class')).toBe(false);
		expect(p.hasAttribute('id')).toBe(false);
		expect(p.childNodes).toHaveLength(2);
		expect(p.firstChild!.nodeName).toBe('EM');
		expect(p.textContent).toBe('inner tail');
	});

	test('behavior: Tailwind block-class span converts to p', () => {
		const document = parseDocument('<div id="root"><span class="mt-2 block text-sm">text</span></div>');
		const root = document.getElementById('root')!;
		convertBlockSpans(root, document);
		const p = root.querySelector('p')!;
		expect(p.textContent).toBe('text');
	});

	test('behavior: display:block style span converts to p', () => {
		const document = parseDocument('<div id="root"><span style="display: block; color: red">text</span></div>');
		const root = document.getElementById('root')!;
		convertBlockSpans(root, document);
		const p = root.querySelector('p')!;
		expect(p.textContent).toBe('text');
	});

	test('behavior: block span keeps only children, drops span attributes', () => {
		const document = parseDocument('<div id="root"><span class="block" data-x="1"><strong>s</strong></span></div>');
		const root = document.getElementById('root')!;
		convertBlockSpans(root, document);
		const p = root.querySelector('p')!;
		expect(p.hasAttribute('class')).toBe(false);
		expect(p.hasAttribute('data-x')).toBe(false);
		expect(p.firstChild!.nodeName).toBe('STRONG');
	});

	test('behavior: whitespace-only and non-block spans are preserved', () => {
		const document = parseDocument(
			'<div id="root"><span class="block">  </span><span style="color: red">inline</span><span class="inline-block">ib</span></div>'
		);
		const root = document.getElementById('root')!;
		convertBlockSpans(root, document);
		expect(root.querySelector('p')).toBeNull();
		expect(root.querySelectorAll('span')).toHaveLength(3);
	});

	test('behavior: class containing "block" as substring is not treated as Tailwind block', () => {
		const document = parseDocument('<div id="root"><span class="inline-block">x</span></div>');
		const root = document.getElementById('root')!;
		convertBlockSpans(root, document);
		expect(root.querySelector('p')).toBeNull();
		expect(root.querySelector('span')).not.toBeNull();
	});

	test('debug logging: counts emit only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});

		const quietDoc = parseDocument('<div id="root"><span data-as="p">a</span><span class="block">b</span></div>');
		const quietRoot = quietDoc.getElementById('root')!;
		convertDataAsSpans(quietRoot, quietDoc, false);
		convertBlockSpans(quietRoot, quietDoc, false);
		expect(spy).not.toHaveBeenCalled();

		const loudDoc = parseDocument('<div id="root"><span data-as="p">a</span><span class="block">b</span></div>');
		const loudRoot = loudDoc.getElementById('root')!;
		convertDataAsSpans(loudRoot, loudDoc, true);
		convertBlockSpans(loudRoot, loudDoc, true);
		expect(spy).toHaveBeenCalledTimes(2);
		expect(spy.mock.calls[0]).toEqual(['html2md:', 'Converted data-as spans:', 1]);
		expect(spy.mock.calls[1]).toEqual(['html2md:', 'Converted block spans to paragraphs:', 1]);
	});
});
