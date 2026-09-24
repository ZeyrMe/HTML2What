import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { resolveSvgColors } from '../../src/stages/normalize/svg';

const srcRoot = join(__dirname, '../../src');
const standardizePath = join(srcRoot, 'standardize.ts');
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
	test('fail-closed: SVG color resolution lives in the normalize svg module, not standardize.ts', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		expect(standardizeSource, 'standardize.ts still defines resolveSvgColors').not.toContain(
			'function resolveSvgColors'
		);
		expect(standardizeSource).toContain(
			"import { resolveSvgColors } from './stages/normalize/svg'"
		);
		const moduleSource = readFileSync(modulePath, 'utf8');
		expect(moduleSource).toContain('export function resolveSvgColors');
	});

	test('fail-closed: SVG fallback helpers moved with the flow and stay private to the svg module', () => {
		const standardizeSource = readFileSync(standardizePath, 'utf8');
		for (const helper of ['hasStyleProp', 'applySvgFallbackStyles', 'resolveTailwindClasses']) {
			// the only mention left in standardize.ts is the migration comment
			expect(
				standardizeSource.match(new RegExp(`\\b${helper}\\b`, 'g'))?.length,
				`${helper} referenced outside the migration comment`
			).toBe(1);
			expect(standardizeSource).not.toContain(`function ${helper}`);
		}
		const moduleSource = readFileSync(modulePath, 'utf8');
		for (const helper of ['hasStyleProp', 'applySvgFallbackStyles', 'resolveTailwindClasses']) {
			expect(moduleSource).toContain(`function ${helper}`);
		}
		// helpers are not exported — no compatibility alias surface
		expect(moduleSource).not.toMatch(/export (?:function|const) (?:hasStyleProp|applySvgFallbackStyles|resolveTailwindClasses)/);
	});

	test('fail-closed: no compatibility alias remains in standardize.ts', () => {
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
});
