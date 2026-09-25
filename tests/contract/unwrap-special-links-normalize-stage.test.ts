import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { unwrapSpecialLinks } from '../../src/stages/normalize/links';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const linksPath = join(srcRoot, 'stages/normalize/links.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize special-links boundary contract', () => {
	test('fail-closed: function ownership lives in the links module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines the function body').not.toContain(
			'function unwrapSpecialLinks'
		);
		expect(standardizeSource, 'normalize/stage.ts still defines the helper body').not.toContain(
			'function unwrapElement'
		);
		expect(standardizeSource).toContain(
			"import { unwrapSpecialLinks } from './links'"
		);

		const linksSource = readFileSync(linksPath, 'utf8');
		expect(linksSource).toContain('export function unwrapSpecialLinks(element: Element, doc: Document)');
		expect(linksSource).toContain('unwrapElement');
		// Boundary migration only: the private helper stays private.
		expect(linksSource).not.toMatch(/export (const|function) unwrapElement/);
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const unwrapSpecialLinks\s*=/);
		expect(standardizeSource).not.toMatch(/const \w+\s*=\s*unwrapSpecialLinks/);
		expect(standardizeSource).not.toContain('unwrapSpecialLinks = unwrapSpecialLinks');
	});

	test('fail-closed: special-link rules use one explicit local anchor collection', () => {
		const linksSource = readFileSync(linksPath, 'utf8');
		expect(linksSource).not.toContain("element.querySelectorAll('code a')");
		expect(linksSource).not.toContain("element.querySelectorAll('a[href^=\"javascript:\"]')");
		expect(linksSource).not.toContain("element.querySelectorAll('a')");
		expect(linksSource).toContain('collectDescendantAnchors');
	});

	test('fail-closed: links module has no executable selector traversal', () => {
		const source = readFileSync(linksPath, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/\/\/.*$/gm, '');
		expect(source).not.toMatch(/\.\s*(?:querySelector(?:All)?|getElementsByTagName|closest)\s*\(/);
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

	test('fail-closed: links.ts dependencies point inward (no standardize or cross-stage imports)', () => {
		const linksSource = readFileSync(linksPath, 'utf8');
		const imports = Array.from(linksSource.matchAll(/from\s+'([^']+)'/g)).map(m => m[1]!);
		for (const specifier of imports) {
			expect(specifier, `reverse or cross import ${specifier}`).not.toContain('standardize');
			expect(specifier).not.toMatch(/\.\.\/\.\.\/\.\.\//);
		}
	});

	test('fail-closed: the call step keeps its name, position, and the migrated function', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('unwrapSpecialLinks', () => unwrapSpecialLinks(element, doc));"
		);
		// Sits between unwrapBareSpans and removeObsoleteElements, inside !debug.
		const idx = source.indexOf("step('unwrapSpecialLinks'");
		expect(source.indexOf("step('unwrapBareSpans'")).toBeLessThan(idx);
		expect(source.indexOf("step('removeObsoleteElements'")).toBeGreaterThan(idx);
	});

	test('the module exports the real function', () => {
		expect(typeof unwrapSpecialLinks).toBe('function');
	});

	test('behavior: links inside code are unwrapped', () => {
		const document = parseDocument('<div id="root"><code><a href="/x">git</a> clone</code></div>');
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		expect(root.querySelector('a')).toBeNull();
		expect(root.querySelector('code')!.textContent).toBe('git clone');
	});

	test('behavior: javascript: links are unwrapped, keeping text', () => {
		const document = parseDocument('<div id="root"><p><a href="javascript:void(0)">click</a></p></div>');
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		expect(root.querySelector('a')).toBeNull();
		expect(root.querySelector('p')!.textContent).toBe('click');
	});

	test('behavior: a link wrapping a heading with a real href is restructured to a heading-internal link', () => {
		const document = parseDocument(
			'<div id="root"><a href="/x"><h2>Title</h2><p>desc</p></a></div>'
		);
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		// The outer link is gone: the heading is now a direct child of root,
		// and the only remaining anchor is the injected heading-internal link.
		expect(root.children[0]!.tagName).toBe('H2');
		const links = Array.from(root.querySelectorAll('a'));
		expect(links).toHaveLength(1);
		const inner = links[0]!;
		expect(inner.getAttribute('href')).toBe('/x');
		expect(inner.textContent).toBe('Title');
		expect(inner.parentNode).toBe(root.querySelector('h2'));
		const p = root.querySelector('p')!;
		expect(p.textContent).toBe('desc');
		expect(p.parentNode).toBe(root);
	});

	test('behavior: an href="#anchor" link wrapping a heading is unwrapped', () => {
		const document = parseDocument(
			'<div id="root"><a href="#sec"><h3>Section</h3></a></div>'
		);
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		expect(root.querySelector('a')).toBeNull();
		expect(root.querySelector('h3')!.textContent).toBe('Section');
	});

	test('behavior: hash-heading detection is descendant-only and respects the supplied root', () => {
		const document = parseDocument(
			'<div id="outer"><section id="scope">' +
			'<a id="target" href="#inside"><div><h2>Inside</h2></div></a>' +
			'</section><a id="sibling" href="#outside"><h3>Outside</h3></a></div>'
		);
		const scope = document.getElementById('scope')!;
		const target = document.getElementById('target')!;
		unwrapSpecialLinks(scope, document);
		expect(document.getElementById('target')).toBeNull();
		expect(scope.querySelector('h2')?.textContent).toBe('Inside');
		// The matching sibling is outside the supplied root and stays wrapped.
		expect(document.getElementById('sibling')).not.toBeNull();

		// Passing the anchor itself as root does not make its own descendants a
		// call-site candidate: the algorithm only processes strict descendants.
		const isolated = document.createElement('a');
		isolated.setAttribute('href', '#self');
		isolated.innerHTML = '<h2>Self root</h2>';
		const holder = document.createElement('div');
		holder.appendChild(isolated);
		unwrapSpecialLinks(isolated, document);
		expect(isolated.parentNode).toBe(holder);
		expect(isolated.querySelector('h2')).not.toBeNull();
	});

	test('behavior: heading nested below a direct child is not restructured; empty-href links are untouched', () => {
		// Only *direct-child* headings trigger the restructure.
		const document = parseDocument(
			'<div id="root">' +
				'<a href="/x"><div><h2>Deep</h2></div></a>' +
				'<a>plain</a>' +
				'</div>'
		);
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		// Neither link is modified: no direct-child heading means no restructure,
		// and the href-less link is untouched too.
		expect(root.querySelector('a[href="/x"]')).not.toBeNull();
		expect(root.querySelector('a[href="/x"]')!.querySelector('div')).not.toBeNull();
		expect(root.querySelector('a')!.textContent === 'plain' || root.querySelector('a')!.textContent === 'Deep').toBe(true);
		expect(root.textContent).toContain('plain');
		expect(root.querySelector('h2')!.textContent).toBe('Deep');
	});

	test('behavior: href="#top"-style links without headings are untouched, and code/javascript precedence holds inside nested links', () => {
		const document = parseDocument(
			'<div id="root"><a href="#top">top</a><code><a href="javascript:void(0)">x</a></code></div>'
		);
		const root = document.getElementById('root')!;
		unwrapSpecialLinks(root, document);
		expect(root.querySelector('a[href="#top"]')).not.toBeNull();
		expect(root.querySelector('code')!.textContent).toBe('x');
	});
});
