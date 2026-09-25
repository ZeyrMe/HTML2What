import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { removeEmptyElements } from '../../src/stages/normalize/cleanup';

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

describe('RFC-6201 Story C — normalize empty-element cleanup boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the cleanup module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function removeEmptyElements'
		);
		expect(standardizeSource).toContain(
			"import { removeEmptyElements, removeHtmlComments, removeOrphanedDividers, stripExtraBrElements } from './cleanup'"
		);
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).toContain('export function removeEmptyElements');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const removeEmptyElements\s*=/);
		expect(standardizeSource).not.toContain('removeEmptyElements = removeEmptyElements');
	});

	test('fail-closed: empty-element cleanup no longer uses the legacy reverse query scan', () => {
		const cleanupSource = readFileSync(cleanupPath, 'utf8');
		expect(cleanupSource).not.toContain("element.querySelectorAll('*')");
		expect(cleanupSource).not.toContain('.reverse()');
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
		expect(extractorSource).toContain('if (!debug) removeEmptyElements(element, debug);');
		// standardizeContent step call site, after removeObsoleteElements and before removeTrailingHeadings
		expect(source).toContain("step('removeEmptyElements', () => removeEmptyElements(element, debug));");
		const emptyIdx = source.indexOf("step('removeEmptyElements'");
		const obsoleteIdx = source.indexOf("step('removeObsoleteElements'");
		const trailingIdx = source.indexOf("step('removeTrailingHeadings'");
		expect(obsoleteIdx).toBeGreaterThan(-1);
		expect(emptyIdx).toBeGreaterThan(obsoleteIdx);
		expect(trailingIdx).toBeGreaterThan(emptyIdx);
	});

	test('the cleanup module exports the real function', () => {
		expect(typeof removeEmptyElements).toBe('function');
	});

	test('behavior: empty elements are removed', () => {
		const document = parseDocument('<div id="root"><p>A</p><span></span><div> </div></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.innerHTML).toBe('<p>A</p>');
	});

	test('behavior: adjacent empty siblings are not skipped during post-order deletion', () => {
		const document = parseDocument(
			'<div id="root"><span></span><span></span><i></i><p>keep</p></div>'
		);
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.innerHTML).toBe('<p>keep</p>');
	});

	test('behavior: ALLOWED_EMPTY_ELEMENTS are preserved even when empty', () => {
		const document = parseDocument('<div id="root"><p>A</p><img src="x.png"><hr><br><iframe src="a"></iframe></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.querySelector('img')).not.toBeNull();
		expect(root.querySelector('hr')).not.toBeNull();
		expect(root.querySelector('br')).not.toBeNull();
		expect(root.querySelector('iframe')).not.toBeNull();
	});

	test('behavior: divs containing only comma spans are removed (special case)', () => {
		const document = parseDocument(
			'<div id="root"><div><span>,</span><span> </span></div><p>keep</p></div>'
		);
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.querySelectorAll('div').length).toBe(0);
		expect(root.querySelector('p')?.textContent).toBe('keep');
	});

	test('behavior: divs with real text spans are kept', () => {
		const document = parseDocument('<div id="root"><div><span>hello</span></div></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.querySelector('div > div > span')?.textContent).toBe('hello');
	});

	test('behavior: NBSP-only content is semantically non-empty and kept', () => {
		const document = parseDocument('<div id="root"><div>\u00A0</div><p>x</p></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.children.length).toBe(2);
	});

	test('behavior: br-only elements are treated as empty spacers and removed', () => {
		const document = parseDocument('<div id="root"><div><br></div><p>A</p></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.querySelector('div')).toBeNull();
		expect(root.querySelector('p')?.textContent).toBe('A');
	});

	test('behavior: deepest-first — empty parents of removed empty children do not survive', () => {
		const document = parseDocument('<div id="root"><div><section><span></span></section></div><p>A</p></div>');
		const root = document.getElementById('root')!;
		removeEmptyElements(root);
		expect(root.querySelector('div')).toBeNull();
		expect(root.querySelector('section')).toBeNull();
		expect(root.querySelector('p')?.textContent).toBe('A');
	});

	test('debug logging: logDebug emits the removed count only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const quiet = parseDocument('<div id="root"><span></span><p>A</p></div>');
		removeEmptyElements(quiet.getElementById('root')!, false);
		expect(spy).not.toHaveBeenCalled();

		const loud = parseDocument('<div id="root"><span></span><p>A</p></div>');
		removeEmptyElements(loud.getElementById('root')!, true);
		expect(spy).toHaveBeenCalledTimes(1);
		const [prefix, message, count] = spy.mock.calls[0]!;
		expect(prefix).toBe('Defuddle:');
		expect(message).toBe('Removed empty elements:');
		expect(count).toBe(1);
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
