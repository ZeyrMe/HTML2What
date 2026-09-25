import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test, vi, afterEach } from 'vitest';
import { parseDocument } from '../helpers';
import { stripUnwantedAttributes } from '../../src/stages/normalize/attributes';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const extractorOutputPath = join(srcRoot, 'stages/normalize/extractor-output.ts');
const attributesPath = join(srcRoot, 'stages/normalize/attributes.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize attribute-strip boundary contract', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('fail-closed: function and helper ownership lives in the attributes module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function stripUnwantedAttributes'
		);
		expect(standardizeSource, 'normalize/stage.ts still defines the helper body').not.toContain(
			'function filterExtractorClasses'
		);
		expect(standardizeSource).toContain(
			"import { stripUnwantedAttributes } from './attributes'"
		);
		const attributesSource = readFileSync(attributesPath, 'utf8');
		expect(attributesSource).toContain('export function stripUnwantedAttributes');
		expect(attributesSource).toContain('function filterExtractorClasses');
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const stripUnwantedAttributes\s*=/);
		expect(standardizeSource).not.toMatch(/const filterExtractorClasses\s*=/);
		expect(standardizeSource).not.toContain('stripUnwantedAttributes = stripUnwantedAttributes');
	});

	test('fail-closed: attribute stripping uses explicit local recursion', () => {
		const moduleText = readFileSync(attributesPath, 'utf8');
		expect(moduleText).not.toContain("element.querySelectorAll('*')");
		expect(moduleText).not.toContain('const elements = Array.from(element.querySelectorAll');
		expect(moduleText).toContain('walkElements');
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

	test('fail-closed: debug is an explicit parameter, not the pipeline module-level _debug flag', () => {
		const attributesSource = readFileSync(attributesPath, 'utf8');
		expect(attributesSource).not.toMatch(/logDebug\(_debug/);
		expect(attributesSource).not.toMatch(/\b_debug\s*=/);
		expect(attributesSource).toContain('logDebug(debug,');
	});

	test('fail-closed: both call sites pass debug explicitly, step names and order unchanged', () => {
		const source = readFileSync(standardizePath, 'utf8');
		const extractorSource = readFileSync(extractorOutputPath, 'utf8');
		// extractor-output path
		expect(extractorSource).toContain('stripUnwantedAttributes(element, debug, true);');
		// non-debug branch: after removePermalinkAnchors, before unwrapBareSpans
		const stepCalls = source.match(/step\('stripUnwantedAttributes', \(\) => stripUnwantedAttributes\(element, debug\)\);/g);
		expect(stepCalls).toHaveLength(2);
		const first = source.indexOf("step('stripUnwantedAttributes'");
		const second = source.indexOf("step('stripUnwantedAttributes'", first + 1);
		// non-debug branch: after removePermalinkAnchors, before unwrapBareSpans
		const permalinkIdx = source.indexOf("step('removePermalinkAnchors'");
		const bareSpansIdx = source.indexOf("step('unwrapBareSpans'");
		expect(source.indexOf("step('removePermalinkAnchors'", permalinkIdx + 1)).toBe(-1);
		expect(first).toBeGreaterThan(permalinkIdx);
		expect(bareSpansIdx).toBeGreaterThan(first);
		// debug branch: before that branch's removeTrailingHeadings
		const secondTrailingIdx = source.indexOf("step('removeTrailingHeadings'", source.indexOf("step('removeTrailingHeadings'") + 1);
		expect(second).toBeGreaterThan(first);
		expect(second).toBeLessThan(secondTrailingIdx);
	});

	test('the module exports the real function', () => {
		expect(typeof stripUnwantedAttributes).toBe('function');
	});

	test('behavior: normal mode keeps only ALLOWED_ATTRIBUTES', () => {
		const document = parseDocument(
			'<div id="root"><a href="/x" style="color:red" onclick="evil()" title="t">link</a></div>'
		);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, false);
		const a = root.querySelector('a')!;
		expect(a.getAttribute('href')).toBe('/x');
		expect(a.getAttribute('title')).toBe('t');
		expect(a.hasAttribute('style')).toBe(false);
		expect(a.hasAttribute('onclick')).toBe(false);
	});

	test('behavior: debug mode keeps debug attributes and data-* attributes', () => {
		const document = parseDocument(
			'<div id="root"><a class="c" id="i" data-x="1" style="color:red" onclick="evil()">link</a></div>'
		);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, true);
		const a = root.querySelector('a')!;
		expect(a.getAttribute('class')).toBe('c');
		expect(a.getAttribute('id')).toBe('i');
		expect(a.getAttribute('data-x')).toBe('1');
		expect(a.hasAttribute('style')).toBe(false);
		expect(a.hasAttribute('onclick')).toBe(false);
	});

	test('behavior: SVG keeps rendering attributes but loses class in normal mode; debug keeps it', () => {
		const svg = '<svg class="icon" viewBox="0 0 1 1"><path class="p" fill="#000" d="M0 0"/></svg>';
		const normal = parseDocument(`<div id="root">${svg}</div>`);
		const normalRoot = normal.getElementById('root')!;
		stripUnwantedAttributes(normalRoot, false);
		const normalSvg = normalRoot.querySelector('svg')!;
		const normalPath = normalRoot.querySelector('path')!;
		expect(normalSvg.hasAttribute('class')).toBe(false);
		expect(normalSvg.getAttribute('viewBox')).toBe('0 0 1 1');
		expect(normalPath.hasAttribute('class')).toBe(false);
		expect(normalPath.getAttribute('fill')).toBe('#000');
		expect(normalPath.getAttribute('d')).toBe('M0 0');

		const loud = parseDocument(`<div id="root">${svg}</div>`);
		const loudRoot = loud.getElementById('root')!;
		stripUnwantedAttributes(loudRoot, true);
		expect(loudRoot.querySelector('svg')!.getAttribute('class')).toBe('icon');
		expect(loudRoot.querySelector('path')!.getAttribute('class')).toBe('p');
		expect(loudRoot.querySelector('path')!.getAttribute('fill')).toBe('#000');
	});

	test('behavior: footnote ids, code language class, footnote-backref, and callout classes survive', () => {
		const document = parseDocument(
			'<div id="root">' +
				'<sup id="fnref:1">1</sup>' +
				'<li id="fn:1">footnote</li>' +
				'<div id="footnotes"></div>' +
				'<code class="language-ts">x</code>' +
				'<a class="footnote-backref" href="#fn:1">back</a>' +
				'<div class="callout">c</div>' +
				'<div class="callout-warning">w</div>' +
				'</div>'
		);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, false);
		expect(root.querySelector('sup')!.getAttribute('id')).toBe('fnref:1');
		expect(root.querySelector('li')!.getAttribute('id')).toBe('fn:1');
		expect(root.querySelector('#footnotes')).not.toBeNull();
		expect(root.querySelector('code')!.getAttribute('class')).toBe('language-ts');
		expect(root.querySelector('a')!.getAttribute('class')).toBe('footnote-backref');
		const callouts = Array.from(root.querySelectorAll('div')).map(d => d.getAttribute('class'));
		expect(callouts).toContain('callout');
		expect(callouts).toContain('callout-warning');
	});

	test('behavior: extractorOutput keeps only extractor class tokens and data-defuddle', () => {
		const html =
			'<div id="root" data-defuddle="1" class="page-shell comments github">' +
			'<div class="comment comment-author page-junk">body</div>' +
			'</div>';
		const document = parseDocument(html);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, false, true);
		expect(root.getAttribute('data-defuddle')).toBe('1');
		expect(root.getAttribute('class')).toBe('comments github');
		const comment = root.querySelector('div')!;
		expect(comment.getAttribute('class')).toBe('comment comment-author');

		// Without extractorOutput the same markup is stripped by the normal whitelist.
		const plain = parseDocument(html);
		const plainRoot = plain.getElementById('root')!;
		stripUnwantedAttributes(plainRoot, false);
		expect(plainRoot.hasAttribute('data-defuddle')).toBe(false);
		expect(plainRoot.hasAttribute('class')).toBe(false);
		expect(plainRoot.querySelector('div')!.hasAttribute('class')).toBe(false);
	});

	test('behavior: extractorOutput debug mode keeps every class intact', () => {
		const document = parseDocument(
			'<div id="root" class="page-shell comments"><p class="comment anything">x</p></div>'
		);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, true, true);
		expect(root.getAttribute('class')).toBe('page-shell comments');
		expect(root.querySelector('p')!.getAttribute('class')).toBe('comment anything');
	});

	test('behavior: the root element itself and all descendants are traversed', () => {
		const document = parseDocument(
			'<div id="root" style="a"><section style="b"><p style="c">x</p></section></div>'
		);
		const root = document.getElementById('root')!;
		stripUnwantedAttributes(root, false);
		expect(root.hasAttribute('style')).toBe(false);
		expect(root.querySelector('section')!.hasAttribute('style')).toBe(false);
		expect(root.querySelector('p')!.hasAttribute('style')).toBe(false);
	});

	test('debug logging: logDebug emits the strip count only when debug is true', () => {
		const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
		const quiet = parseDocument('<div id="root"><a style="a" href="/x">x</a></div>');
		stripUnwantedAttributes(quiet.getElementById('root')!, false);
		expect(spy).not.toHaveBeenCalled();

		const loud = parseDocument('<div id="root"><a style="a" href="/x">x</a></div>');
		stripUnwantedAttributes(loud.getElementById('root')!, true);
		expect(spy).toHaveBeenCalledTimes(1);
		const [prefix, message, count] = spy.mock.calls[0]!;
		expect(prefix).toBe('Defuddle:');
		expect(message).toBe('Stripped attributes:');
		expect(count).toBe(1);
	});
});
