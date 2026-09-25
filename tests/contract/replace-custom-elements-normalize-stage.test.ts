import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { replaceCustomElements } from '../../src/stages/normalize/custom-elements';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const modulePath = join(srcRoot, 'stages/normalize/custom-elements.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize custom-elements boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the custom-elements module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function replaceCustomElements'
		);
		expect(standardizeSource).toContain(
			"import { replaceCustomElements } from './custom-elements'"
		);
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).toContain('export function replaceCustomElements');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const replaceCustomElements\s*=/);
		expect(standardizeSource).not.toContain('replaceCustomElements = replaceCustomElements');
	});

	test('fail-closed: custom-element cleanup uses local recursive traversal', () => {
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).not.toContain("querySelectorAll('*')");
		expect(moduleSource).not.toContain('const customElements = Array.from');
		expect(moduleSource).toContain('for (const child of Array.from(parent.children))');
		expect(moduleSource).toContain('processChildren');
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

	test('fail-closed: standardizeContent passes debug explicitly, step name and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('replaceCustomElements', () => replaceCustomElements(element, doc, debug));"
		);
		// non-debug branch: after resolveSvgColors, before convertDataAsSpans
		const replaceIdx = source.indexOf("step('replaceCustomElements'");
		const svgIdx = source.indexOf("step('resolveSvgColors'");
		const dataSpansIdx = source.indexOf("step('convertDataAsSpans'");
		expect(svgIdx).toBeGreaterThan(-1);
		expect(replaceIdx).toBeGreaterThan(svgIdx);
		expect(dataSpansIdx).toBeGreaterThan(replaceIdx);
		// exactly one step call site (the non-debug branch only)
		expect(source.indexOf("step('replaceCustomElements'", replaceIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof replaceCustomElements).toBe('function');
	});

	test('behavior: hyphenated elements are replaced by divs with children moved', () => {
		const document = parseDocument('<div id="root"><my-card><p>A</p><span>B</span></my-card></div>');
		const root = document.getElementById('root')!;
		replaceCustomElements(root, document);
		expect(root.innerHTML).toBe('<div><p>A</p><span>B</span></div>');
	});

	test('behavior: nested custom elements are processed in reverse (deepest-first) order', () => {
		const document = parseDocument('<div id="root"><outer-el><inner-el>x</inner-el></outer-el></div>');
		const root = document.getElementById('root')!;
		replaceCustomElements(root, document);
		expect(root.innerHTML).toBe('<div><div>x</div></div>');
	});

	test('behavior: inline-listed hyphenated elements are preserved', () => {
		const document = parseDocument('<div id="root"><p>keep</p><relative-time>today</relative-time></div>');
		const root = document.getElementById('root')!;
		replaceCustomElements(root, document);
		expect(root.querySelector('p')).not.toBeNull();
		expect(root.querySelector('relative-time')).not.toBeNull();
		expect(root.querySelector('relative-time')!.textContent).toBe('today');
	});

	test('behavior: SVG elements inside custom elements are not treated as custom', () => {
		const document = parseDocument(
			'<div id="root"><svg><a-path d="M0 0"/></svg><a href="#">link</a></div>'
		);
		const root = document.getElementById('root')!;
		replaceCustomElements(root, document);
		expect(root.querySelector('svg')).not.toBeNull();
		expect(root.querySelector('a-path')).not.toBeNull();
		expect(root.querySelector('a')).not.toBeNull();
		expect(root.innerHTML).toContain('<svg><a-path');
	});

	test('behavior: custom elements have no attributes carried over to the replacement div', () => {
		const document = parseDocument('<div id="root"><my-el class="c" data-x="1">t</my-el></div>');
		const root = document.getElementById('root')!;
		replaceCustomElements(root, document);
		const div = root.querySelector('div')!;
		expect(div.hasAttribute('class')).toBe(false);
		expect(div.hasAttribute('data-x')).toBe(false);
		expect(div.textContent).toBe('t');
	});

	test('debug logging: logDebug emits the replacement count only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const quiet = parseDocument('<div id="root"><a-el>1</a-el><b-el>2</b-el></div>');
		replaceCustomElements(quiet.getElementById('root')!, quiet, false);
		expect(spy).not.toHaveBeenCalled();

		const loud = parseDocument('<div id="root"><a-el>1</a-el><b-el>2</b-el></div>');
		replaceCustomElements(loud.getElementById('root')!, loud, true);
		expect(spy).toHaveBeenCalledTimes(1);
		const [prefix, message, detail] = spy.mock.calls[0]!;
		expect(prefix).toBe('Defuddle:');
		expect(message).toBe('Replaced custom elements with divs:');
		expect(detail).toBe(2);
	});
});
