import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { resolveSvgColors } from '../../src/stages/normalize/svg';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'stages/normalize/stage.ts');
const modulePath = join(srcRoot, 'stages/normalize/svg.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — normalize svg boundary contract (boundary migration, algorithm unchanged)', () => {
	test('fail-closed: SVG color resolution lives in the normalize svg module, not the normalize pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'normalize/stage.ts still defines resolveSvgColors').not.toContain(
			'function resolveSvgColors'
		);
		expect(standardizeSource).toContain(
			"import { resolveSvgColors } from './svg'"
		);
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).toContain('export function resolveSvgColors');
	});

	test('fail-closed: SVG fallback helpers moved with the flow and stay private to the svg module', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		for (const helper of ['hasStyleProp', 'applySvgFallbackStyles', 'resolveTailwindClasses']) {
			// no pipeline mention of the svg-private helpers remains at all
			expect(
				standardizeSource.match(new RegExp(`\\b${helper}\\b`, 'g'))?.length ?? 0
			).toBe(0);
			expect(standardizeSource).not.toContain(`function ${helper}`);
		}
		const moduleSource = readFileSync(modulePath, 'utf8');
		for (const helper of ['hasStyleProp', 'applySvgFallbackStyles', 'resolveTailwindClasses']) {
			expect(moduleSource).toContain(`function ${helper}`);
		}
		// helpers are not exported — no compatibility alias surface
		expect(moduleSource).not.toMatch(/export (?:function|const) (?:hasStyleProp|applySvgFallbackStyles|resolveTailwindClasses)/);
	});

	test('fail-closed: no compatibility alias remains in the pipeline', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource).not.toMatch(/const resolveSvgColors\s*=/);
		expect(standardizeSource).not.toContain('resolveSvgColors = resolveSvgColors');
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

	test('fail-closed: step name and call order unchanged in standardizeContent', () => {
		const source = readFileSync(standardizePath, 'utf8');
		expect(source).toContain(
			"step('resolveSvgColors', () => resolveSvgColors(element, doc));"
		);
		const elementsIdx = source.indexOf("step('standardizeElements'");
		const svgIdx = source.indexOf("step('resolveSvgColors'");
		const replaceIdx = source.indexOf("step('replaceCustomElements'");
		expect(elementsIdx).toBeGreaterThan(-1);
		expect(svgIdx).toBeGreaterThan(elementsIdx);
		expect(replaceIdx).toBeGreaterThan(svgIdx);
		// exactly one step call site (the shared pre-debug branch)
		expect(source.indexOf("step('resolveSvgColors'", svgIdx + 1)).toBe(-1);
	});

	test('fail-closed: the svg module has no module-level debug state', () => {
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).not.toMatch(/let\s+_debug/);
		expect(moduleSource).not.toMatch(/_debug\s*=/);
	});

	test('fail-closed: SVG traversal does not regress to selector or closest scans', () => {
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).not.toMatch(/querySelector(All)?\s*\(/);
		expect(moduleSource).not.toMatch(/\.closest\s*\(/);
	});

	test('the module exports the real function', () => {
		expect(typeof resolveSvgColors).toBe('function');
	});

	test('behavior: CSS variable fill resolves via Tailwind palette in non-browser documents', () => {
		const document = parseDocument(
			'<div id="root"><svg><rect class="c" fill="var(--color-amber-600)" width="4" height="4"/></svg></div>'
		);
		const root = document.getElementById('root')!;
		resolveSvgColors(root, document);
		const rect = root.querySelector('rect')!;
		expect(rect.getAttribute('fill')).toBe('#d97706');
	});

	test('behavior: unstyled classed shapes get fallback fill=none / stroke=currentColor', () => {
		const document = parseDocument(
			'<div id="root"><svg><rect class="c" width="4" height="4"/><line class="l" x1="0" y1="0" x2="4" y2="4"/></svg></div>'
		);
		const root = document.getElementById('root')!;
		resolveSvgColors(root, document);
		const rect = root.querySelector('rect')!;
		const line = root.querySelector('line')!;
		expect(rect.getAttribute('fill')).toBe('none');
		expect(line.getAttribute('stroke')).toBe('currentColor');
		expect(line.getAttribute('stroke-opacity')).toBe('0.2');
	});

	test('behavior: Tailwind classes are resolved to concrete attributes', () => {
		const document = parseDocument(
			'<div id="root"><svg><rect class="fill-red-500/50" width="4" height="4"/></svg></div>'
		);
		const root = document.getElementById('root')!;
		resolveSvgColors(root, document);
		const rect = root.querySelector('rect')!;
		expect(rect.getAttribute('fill')).toBe('rgba(239,68,68,0.5)');
		expect(rect.hasAttribute('class')).toBe(false);
	});

	test('behavior: non-rendered SVG containers stay isolated while visible shapes receive fallback styles', () => {
		const document = parseDocument(
			'<div id="root"><svg>' +
			'<defs><path class="shape" d="M0 0"/></defs>' +
			'<clipPath><path class="shape" d="M0 0"/></clipPath>' +
			'<mask><path class="shape" d="M0 0"/></mask>' +
			'<pattern><path class="shape" d="M0 0"/></pattern>' +
			'<marker><path class="shape" d="M0 0"/></marker>' +
			'<path class="shape" d="M0 0"/>' +
			'</svg></div>'
		);
		const root = document.getElementById('root')!;
		resolveSvgColors(root, document);
		const isolated = root.querySelectorAll('defs path, clipPath path, mask path, pattern path, marker path');
		for (const path of Array.from(isolated)) {
			expect(path.hasAttribute('fill')).toBe(false);
			expect(path.hasAttribute('stroke')).toBe(false);
		}
		const visible = root.querySelector('svg > path')!;
		expect(visible.getAttribute('fill')).toBe('none');
		expect(visible.getAttribute('stroke')).toBe('currentColor');
	});

	test('behavior: a nested SVG style element preserves the existing fallback early return', () => {
		const document = parseDocument(
			'<div id="root"><svg><defs><style>.shape{fill:red}</style></defs><path class="shape" d="M0 0"/></svg></div>'
		);
		const root = document.getElementById('root')!;
		resolveSvgColors(root, document);
		const visible = root.querySelector('svg > path')!;
		expect(visible.hasAttribute('fill')).toBe(false);
		expect(visible.hasAttribute('stroke')).toBe(false);
	});

	test('behavior: traversal is scoped to the supplied root and does not touch sibling SVGs', () => {
		const document = parseDocument(
			'<div id="outside"><svg><rect fill="var(--color-amber-600)"/></svg></div>' +
			'<div id="root"><svg><rect fill="var(--color-amber-600)"/></svg></div>'
		);
		const root = document.getElementById('root')!;
		const outside = document.getElementById('outside')!;
		resolveSvgColors(root, document);
		expect(root.querySelector('rect')!.getAttribute('fill')).toBe('#d97706');
		expect(outside.querySelector('rect')!.getAttribute('fill')).toBe('var(--color-amber-600)');
	});
});
