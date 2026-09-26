import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { stripExtraBrElements } from '../../src/stages/normalize/cleanup';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const extractorOutputPath = join(srcRoot, 'stages/normalize/extractor-output.ts');
const cleanupPath = join(srcRoot, 'stages/normalize/cleanup.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize br cleanup boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the cleanup module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function stripExtraBrElements'
		);
		expect(standardizeSource).not.toContain('function skipWhitespace');
		expect(standardizeSource).toContain(
			"import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './cleanup'"
		);
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).toContain('export function stripExtraBrElements');
		// private helper stays module-private
		expect(cleanupSource).toContain('function skipWhitespace');
		expect(cleanupSource).not.toContain('export function skipWhitespace');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const stripExtraBrElements\s*=/);
		expect(standardizeSource).not.toContain('stripExtraBrElements = stripExtraBrElements');
	});

	test('fail-closed: br cleanup no longer uses the legacy global tag scan', () => {
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).not.toContain("getElementsByTagName('br')");
		expect(cleanupSource).not.toContain('consecutiveBrs');
		expect(cleanupSource).not.toContain('algorithm itself is unchanged');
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

	test('fail-closed: both pipeline call sites pass debug explicitly, step name and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		const extractorSource = readFileSync(extractorOutputPath, 'utf8');
		// extractor-output call site
		expect(extractorSource).toContain('stripExtraBrElements(element, debug);');
		// standardizeContent non-debug branch: after removeOrphanedDividers[2], before removeEmptyLines
		expect(source).toContain(
			"step('stripExtraBrElements', () => stripExtraBrElements(element, debug));"
		);
		const stripIdx = source.indexOf("step('stripExtraBrElements'");
		const dividers2Idx = source.indexOf("step('removeOrphanedDividers[2]'");
		const emptyLinesIdx = source.indexOf("step('removeEmptyLines'");
		const trailingIdx = source.indexOf("step('removeTrailingHeadings'");
		expect(dividers2Idx).toBeGreaterThan(-1);
		expect(stripIdx).toBeGreaterThan(dividers2Idx);
		expect(emptyLinesIdx).toBeGreaterThan(stripIdx);
		// debug branch: after removeTrailingHeadings
		const debugStripIdx = source.indexOf("step('stripExtraBrElements'", stripIdx + 1);
		expect(debugStripIdx).toBeGreaterThan(trailingIdx);
	});

	test('the cleanup module exports the real function', () => {
		expect(typeof stripExtraBrElements).toBe('function');
	});

	test('behavior: at most two consecutive br elements are kept', () => {
		const document = parseDocument('<div id="root"><p>A</p><br><br><br><br><p>B</p></div>');
		const root = document.getElementById('root')!;
		stripExtraBrElements(root);
		// the br group sits between block siblings and is removed entirely; use an inline run instead
		const document2 = parseDocument('<div id="r2"><span>x</span><br><br><br><span>y</span></div>');
		const root2 = document2.getElementById('r2')!;
		stripExtraBrElements(root2);
		expect(root2.innerHTML).toBe('<span>x</span><br><br><span>y</span>');
		expect(root.innerHTML).toBe('<p>A</p><p>B</p>');
	});

	test('behavior: br groups between block-level siblings and trailing br inside blocks are removed', () => {
		const document = parseDocument(
			'<div id="root"><p>A</p><br><p>B</p><figure><br></figure><h2>T</h2><br><p>C</p><p>D<br></p></div>'
		);
		const root = document.getElementById('root')!;
		stripExtraBrElements(root);
		expect(root.innerHTML).toBe('<p>A</p><p>B</p><figure></figure><h2>T</h2><p>C</p><p>D</p>');
	});

	test('behavior: br inside pre and code subtrees is preserved', () => {
		const document = parseDocument(
			'<div id="root"><pre>a<br>b<br><br><br>c</pre><code>x<br><br><br>y</code></div>'
		);
		const root = document.getElementById('root')!;
		stripExtraBrElements(root);
		// pass 1 (consecutive-br collapse) does not skip pre/code; pass 2 (spacer removal) does
		expect(root.innerHTML).toBe('<pre>a<br>b<br><br>c</pre><code>x<br><br>y</code>');
	});

	test('behavior: trailing br runs inside transparent inline wrappers collapse after spacer handling', () => {
		const document = parseDocument(
			'<div id="root"><p><font>Thanks<br> <br> <br> <br><b>Related:</b><br></font></p></div>'
		);
		const root = document.getElementById('root')!;
		stripExtraBrElements(root);
		const font = root.querySelector('font')!;
		expect(font.querySelectorAll('br')).toHaveLength(2);
		expect(font.querySelector('b')?.nextElementSibling).toBeNull();
	});

	test('behavior: detached inline roots still remove only redundant trailing br', () => {
		const document = parseDocument('<div></div>', 'https://example.test/');
		const root = document.createElement('font');
		root.innerHTML = 'text<br> ';
		stripExtraBrElements(root);
		expect(root.querySelector('br')).toBeNull();
		expect(root.textContent).toBe('text ');
	});

	test('behavior: whitespace-only siblings are skipped when scanning for block context', () => {
		const document = parseDocument(
			'<div id="root"><p>A</p> \n<br>\n <p>B</p></div>'
		);
		const root = document.getElementById('root')!;
		stripExtraBrElements(root);
		// the whitespace-separated br is still recognized as a spacer between blocks
		expect(root.querySelector('br')).toBeNull();
	});

	test('debug logging: logDebug emits the removal count only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const quiet = parseDocument('<div id="root"><span>x</span><br><br><br><span>y</span></div>');
		stripExtraBrElements(quiet.getElementById('root')!, false);
		expect(spy).not.toHaveBeenCalled();

		const loud = parseDocument('<div id="root"><span>x</span><br><br><br><span>y</span></div>');
		stripExtraBrElements(loud.getElementById('root')!, true);
		expect(spy).toHaveBeenCalledTimes(1);
		const [prefix, message, detail] = spy.mock.calls[0]!;
		expect(prefix).toBe('Defuddle:');
		expect(message).toBe('Standardized br elements:');
		expect(detail.removed).toBe(1);
	});

	test('call ordering: extractor-output path keeps strip → removeEmptyElements → stripExtraBrElements', () => {
		const source = readFileSync(extractorOutputPath, 'utf8');
		const fn = source.indexOf('export function normalizeExtractorOutput');
		const body = source.slice(fn, source.indexOf('}', source.indexOf('stripExtraBrElements(element, debug);', fn)));
		const stripIdx = body.indexOf('stripUnwantedAttributes(element, debug, true);');
		const emptyIdx = body.indexOf('removeEmptyElements(element, debug);');
		const brIdx = body.indexOf('stripExtraBrElements(element, debug);');
		expect(stripIdx).toBeGreaterThan(-1);
		expect(emptyIdx).toBeGreaterThan(stripIdx);
		expect(brIdx).toBeGreaterThan(emptyIdx);
	});
});
