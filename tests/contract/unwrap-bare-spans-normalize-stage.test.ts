import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { unwrapBareSpans } from '../../src/stages/normalize/spans';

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

describe('RFC-6201 Story C — normalize bare-span unwrap boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the spans module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function unwrapBareSpans'
		);
		expect(standardizeSource).toContain("} from './spans'");
		expect(standardizeSource).toContain('unwrapBareSpans');
		const spansSource = readFileSync(spansPath, 'utf8');
		expect(spansSource).toContain('export function unwrapBareSpans');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const unwrapBareSpans\s*=/);
		expect(standardizeSource).not.toContain('unwrapBareSpans = unwrapBareSpans');
		expect(spansPath).not.toMatch(/export\s*\{\s*unwrapBareSpans\s+as\s+/);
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

	test('fail-closed: bare-span removal uses explicit local recursion instead of a root selector scan', () => {
		const source = readFileSync(spansPath, 'utf8');
		expect(source).not.toContain("querySelectorAll('span')).reverse()");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+collect|const\s+collect/);
	});

	test('fail-closed: standardizeContent passes debug explicitly, step name and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('unwrapBareSpans', () => unwrapBareSpans(element, debug));"
		);
		// non-debug branch: after stripUnwantedAttributes, before unwrapSpecialLinks
		const stripIdx = source.indexOf("step('stripUnwantedAttributes'");
		const bareSpansIdx = source.indexOf("step('unwrapBareSpans'");
		const specialLinksIdx = source.indexOf("step('unwrapSpecialLinks'");
		expect(stripIdx).toBeGreaterThan(-1);
		expect(bareSpansIdx).toBeGreaterThan(stripIdx);
		expect(specialLinksIdx).toBeGreaterThan(bareSpansIdx);
		// exactly one step call site (the non-debug branch only)
		expect(source.indexOf("step('unwrapBareSpans'", bareSpansIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof unwrapBareSpans).toBe('function');
	});

	test('behavior: bare spans are unwrapped and children move out', () => {
		const document = parseDocument('<div id="root"><p>a<span>b</span>c</p></div>');
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		expect(root.querySelector('span')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('abc');
	});

	test('behavior: the injected root itself is preserved', () => {
		const document = parseDocument('<span id="root">root<span>child</span></span>');
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		expect(root.isConnected).toBe(true);
		expect(root.tagName.toLowerCase()).toBe('span');
		expect(root.textContent).toBe('rootchild');
	});

	test('behavior: nested bare spans collapse in one pass', () => {
		const document = parseDocument(
			'<div id="root"><p>x<span>y<span>z</span></span>w</p></div>'
		);
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		expect(root.querySelectorAll('span')).toHaveLength(0);
		expect(root.querySelector('p')!.textContent).toBe('xyzw');
	});

	test('behavior: spans with attributes are left untouched', () => {
		const document = parseDocument(
			'<div id="root"><p><span class="k">a</span><span data-x="1">b</span><span>c</span></p></div>'
		);
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		const spans = root.querySelectorAll('span');
		expect(spans).toHaveLength(2);
		expect(spans[0]!.getAttribute('class')).toBe('k');
		expect(spans[1]!.getAttribute('data-x')).toBe('1');
		expect(root.querySelector('p')!.textContent).toBe('abc');
	});

	test('behavior: adjacent text nodes are merged via element.normalize()', () => {
		const document = parseDocument('<div id="root"><p>1<span>2</span>3</p></div>');
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		const p = root.querySelector('p')!;
		expect(p.textContent).toBe('123');
		// after normalize() only one text node remains in <p>
		const textNodes = Array.from(p.childNodes).filter(n => n.nodeType === 3);
		expect(textNodes).toHaveLength(1);
	});

	test('behavior: debug log reports the unwrapped count', () => {
		const debugSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const document = parseDocument('<div id="root"><p><span>a</span><span>b</span></p></div>');
		const root = document.getElementById('root')!;
		unwrapBareSpans(root, true);
		expect(debugSpy).toHaveBeenCalledWith('Defuddle:', 'Unwrapped bare spans:', 2);
		expect(root.querySelectorAll('span')).toHaveLength(0);
	});

	test('behavior: no debug log when debug is false (default)', () => {
		const debugSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const document = parseDocument('<div id="root"><p><span>a</span></p></div>');
		const root = document.getElementById('root')!;
		unwrapBareSpans(root);
		expect(debugSpy).not.toHaveBeenCalled();
	});
});
