import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { removeObsoleteElements } from '../../src/stages/normalize/obsolete-elements';
import { normalizeContent } from '../../src/stages/normalize/stage';

const srcRoot = join(__dirname, '../../src');
const pipelinePath = join(srcRoot, 'stages/normalize/stage.ts');
const obsoletePath = join(srcRoot, 'stages/normalize/obsolete-elements.ts');

function listSrcFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...listSrcFiles(full));
		else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) out.push(full);
	}
	return out;
}

describe('RFC-6201 Story C — obsolete-element removal normalize-stage boundary contract', () => {
	test('fail-closed: normalize/stage.ts no longer defines the removal inline', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		expect(source, 'pipeline still inlines the obsolete-element selector').not.toContain(
			'object, embed, applet'
		);
		expect(source).toContain("from './obsolete-elements'");
		expect(source).toContain("step('removeObsoleteElements', () => removeObsoleteElements(element))");
	});

	test('fail-closed: no compatibility alias or second implementation', () => {
		// The selector algorithm body may only live in the stage-owned module.
		const offenders: string[] = [];
		for (const file of listSrcFiles(srcRoot)) {
			if (file === obsoletePath) continue;
			const text = readFileSync(file, 'utf8');
			if (text.includes("'object, embed, applet'")) offenders.push(file);
		}
		expect(offenders).toEqual([]);
	});

	test('fail-closed: removal uses explicit local recursion instead of a root selector scan', () => {
		const source = readFileSync(obsoletePath, 'utf8');
		expect(source).not.toContain("querySelectorAll('object, embed, applet')");
		expect(source).toContain('childNodes');
		expect(source).toMatch(/function\s+walk|const\s+walk/);
	});

	test('fail-closed: the stage module depends inward only', () => {
		const source = readFileSync(obsoletePath, 'utf8');
		expect(source).not.toMatch(/from\s+'\.\.\/\.\.\//);
		expect(source).not.toMatch(/^import\b/m);
		expect(source).not.toMatch(/from\s+'/);
	});

	test('the module exports the real function and the pipeline imports it', () => {
		expect(readFileSync(obsoletePath, 'utf8')).toContain('export function removeObsoleteElements');
		expect(typeof removeObsoleteElements).toBe('function');
	});

	test('behavior: object/embed/applet are removed', () => {
		const document = parseDocument(
			'<div id="root"><p>Intro</p>' +
				'<object data="a.swf"></object>' +
				'<embed src="b.swf">' +
				'<applet code="C.class"></applet>' +
				'<p>Outro</p></div>'
		);
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		expect(root.querySelectorAll('object, embed, applet').length).toBe(0);
		expect(root.querySelectorAll('p').length).toBe(2);
	});

	test('behavior: the injected root itself is preserved', () => {
		const document = parseDocument('<object id="root"><p>Fallback</p></object>');
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		expect(root.isConnected).toBe(true);
		expect(root.tagName.toLowerCase()).toBe('object');
	});

	test('behavior: neighboring media and content are untouched', () => {
		const document = parseDocument(
			'<div id="root">' +
				'<video controls src="v.mp4"></video>' +
				'<iframe src="https://example.com"></iframe>' +
				'<object data="a.swf"><p>Fallback</p></object>' +
				'</div>'
		);
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		expect(root.querySelector('object')).toBeNull();
		expect(root.querySelector('video')).not.toBeNull();
		expect(root.querySelector('iframe')).not.toBeNull();
		// The fallback subtree is removed together with its obsolete host.
		expect(root.querySelector('p')).toBeNull();
	});

	test('behavior: idempotent on a clean subtree', () => {
		const document = parseDocument('<div id="root"><p>Only text</p></div>');
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		removeObsoleteElements(root);
		expect(root.querySelectorAll('p').length).toBe(1);
	});

	test('behavior: nested obsolete elements are removed via the subtree query', () => {
		const document = parseDocument(
			'<div id="root"><div><embed src="x.swf"></div><object data="y.swf"></object></div>'
		);
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		expect(root.querySelectorAll('embed, object').length).toBe(0);
		expect(root.querySelectorAll('div').length).toBe(1);
	});

	test('behavior: tag matching is case-insensitive (XML/foreign-style casing)', () => {
		const document = parseDocument(
			'<div id="root"><OBJECT data="a.swf"></OBJECT><Embed src="b.swf"></div>'
		);
		const root = document.getElementById('root')!;
		removeObsoleteElements(root);
		expect(root.querySelectorAll('object, embed').length).toBe(0);
	});

	test('behavior: text and comment nodes are skipped without error', () => {
		const document = parseDocument(
			'<div id="root">text<!-- comment --><applet code="C.class"></applet></div>'
		);
		const root = document.getElementById('root')!;
		expect(() => removeObsoleteElements(root)).not.toThrow();
		expect(root.textContent!.trim()).toBe('text');
	});

	test('pipeline wiring: step name and call site stay in the !debug block between unwrapSpecialLinks and removeEmptyElements', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		const specialIdx = source.indexOf("step('unwrapSpecialLinks'");
		const obsoleteIdx = source.indexOf("step('removeObsoleteElements'");
		const emptyIdx = source.indexOf("step('removeEmptyElements'");
		expect(specialIdx).toBeGreaterThan(-1);
		expect(obsoleteIdx).toBeGreaterThan(specialIdx);
		expect(emptyIdx).toBeGreaterThan(obsoleteIdx);
		// The debug branch must not run the removal (historical behavior).
		const debugBranch = source.slice(source.indexOf('} else {'), source.indexOf('logDebug(debug,'));
		expect(debugBranch).not.toContain('removeObsoleteElements');
	});

	test('end-to-end: normalizeContent removes obsolete embeds on the !debug path', () => {
		const document = parseDocument(
			'<html><body><div id="root"><p>Text</p><embed src="e.swf"><p>More</p></div></body></html>'
		);
		const root = document.getElementById('root')!;
		normalizeContent(root, { title: 'T' }, document, false);
		expect(root.querySelectorAll('embed').length).toBe(0);
		expect(root.querySelectorAll('p').length).toBeGreaterThanOrEqual(2);
	});
});
