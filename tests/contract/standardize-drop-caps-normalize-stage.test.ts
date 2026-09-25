import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { standardizeDropCaps } from '../../src/stages/normalize/spans';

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

describe('RFC-6201 Story C — normalize drop-caps boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function ownership lives in the spans module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function standardizeDropCaps'
		);
		expect(standardizeSource).toContain(
			"standardizeDropCaps } from './spans'"
		);
		const spansSource = readFileSync(spansPath, 'utf8');
		expect(spansSource).toContain('export function standardizeDropCaps');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const standardizeDropCaps\s*=/);
		expect(standardizeSource).not.toContain('standardizeDropCaps = standardizeDropCaps');
		expect(spansPath).not.toMatch(/export\s*\{\s*standardizeDropCaps\s+as\s+/);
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

	test('fail-closed: spans module uses a private unwrap helper, not standardize unwrapElement', () => {
		const spansSource = readFileSync(spansPath, 'utf8');
		expect(spansSource).toContain('function unwrapInPlace');
		expect(spansSource).not.toMatch(/from\s+'\.\.\/\.\.\/standardize/);
	});

	test('fail-closed: drop-cap collection uses explicit local recursion instead of a root selector scan', () => {
		const source = readFileSync(spansPath, 'utf8');
		expect(source).not.toContain("querySelectorAll('span[data-caps=\"initial\"]')");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+collect|const\s+collect/);
	});

	test('fail-closed: standardizeContent passes debug explicitly, step name first and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('standardizeDropCaps', () => standardizeDropCaps(element, debug));"
		);
		// must remain the first step, before standardizeSpaces
		const dropCapsIdx = source.indexOf("step('standardizeDropCaps'");
		const spacesIdx = source.indexOf("step('standardizeSpaces'");
		expect(dropCapsIdx).toBeGreaterThan(-1);
		expect(spacesIdx).toBeGreaterThan(dropCapsIdx);
		// exactly one step call site
		expect(source.indexOf("step('standardizeDropCaps'", dropCapsIdx + 1)).toBe(-1);
	});

	test('the module exports the real function', () => {
		expect(typeof standardizeDropCaps).toBe('function');
	});

	test('behavior: drop cap merges with adjacent <small> into single text node', () => {
		const document = parseDocument(
			'<div id="root"><p><span data-caps="initial">T</span><small>HE REST</small> of it</p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		expect(root.querySelector('span')).toBeNull();
		expect(root.querySelector('small')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('THE REST of it');
		const p = root.querySelector('p')!;
		const textNodes = Array.from(p.childNodes).filter(n => n.nodeType === 3);
		expect(textNodes).toHaveLength(1);
		expect(textNodes[0]!.textContent).toBe('THE REST of it');
	});

	test('behavior: the injected root itself is preserved', () => {
		const document = parseDocument('<span id="root" data-caps="initial">Root</span>');
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		expect(root.isConnected).toBe(true);
		expect(root.tagName.toLowerCase()).toBe('span');
		expect(root.getAttribute('data-caps')).toBe('initial');
	});

	test('behavior: drop cap without adjacent <small> is unwrapped in place, children preserved', () => {
		const document = parseDocument(
			'<div id="root"><p><span data-caps="initial">T<b>ext</b></span> after</p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		expect(root.querySelector('span')).toBeNull();
		const p = root.querySelector('p')!;
		expect(p.textContent).toBe('Text after');
		expect(p.querySelector('b')!.textContent).toBe('ext');
	});

	test('behavior: nested drop-cap span content is transferred, not lost', () => {
		const document = parseDocument(
			'<div id="root"><p><span data-caps="initial"><em>H</em>i</span><small>there</small></p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		expect(root.querySelector('span')).toBeNull();
		expect(root.querySelector('em')).toBeNull();
		expect(root.querySelector('small')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('Hithere');
	});

	test('behavior: other spans and attributes are left untouched', () => {
		const document = parseDocument(
			'<div id="root"><p><span class="x">keep</span><span data-caps="other">keep2</span></p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		const spans = root.querySelectorAll('span');
		expect(spans).toHaveLength(2);
		expect(spans[0]!.getAttribute('class')).toBe('x');
		expect(spans[1]!.getAttribute('data-caps')).toBe('other');
	});

	test('behavior: debug log reports the standardized count', () => {
		const debugSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const document = parseDocument(
			'<div id="root"><p><span data-caps="initial">A</span><small>bc</a></small></p><p><span data-caps="initial">D</span></p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root, true);
		expect(debugSpy).toHaveBeenCalledWith('Defuddle:', 'Standardized drop caps:', 2);
		expect(root.querySelectorAll('span')).toHaveLength(0);
	});

	test('behavior: no debug log when debug is false (default)', () => {
		const debugSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const document = parseDocument(
			'<div id="root"><p><span data-caps="initial">T</span><small>HE</small></p></div>'
		);
		const root = document.getElementById('root')!;
		standardizeDropCaps(root);
		expect(debugSpy).not.toHaveBeenCalled();
		expect(root.querySelector('p')!.textContent).toBe('THE');
	});
});
