import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { normalizeExtractorOutput } from '../../src/stages/normalize/extractor-output';
import { normalizeContent } from '../../src/stages/normalize/pipeline';

const pipelinePath = join(__dirname, '../../src/stages/normalize/pipeline.ts');

describe('RFC-6201 Story C/D — normalize pipeline explicit-debug contract', () => {
	test('fail-closed: pipeline source has no module-level _debug state', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		expect(source).not.toMatch(/\blet _debug\b/);
		expect(source).not.toMatch(/\bconst _debug\b/);
		expect(source).not.toMatch(/\b_debug\s*=/);
		expect(source).not.toMatch(/logDebug\(_debug/);
		expect(source).not.toMatch(/[^\w']_debug\b/); // no bare _debug reads anywhere in code
	});

	 test('fail-closed: debug is an explicit parameter of both entry points', () => {
		const source = readFileSync(pipelinePath, 'utf8');
		expect(source).toMatch(/export function normalizeContent\(element: Element, metadata: \{ readonly title: string \}, doc: Document, debug: boolean = false/);
		expect(source).toContain('logDebug(debug,');
		const extractorSource = readFileSync(join(__dirname, '../../src/stages/normalize/extractor-output.ts'), 'utf8');
		expect(extractorSource).toContain('export function normalizeExtractorOutput(element: Element, debug: boolean = false)');
	});

	test('behavior: debug mode preserves wrapper structure that non-debug mode flattens', () => {
		// Same input shape, both modes, in that order — a stale module-level
		// debug flag would leak the first mode into the second call.
		const debugDoc = parseDocument('<div id="root"><div class="wrapper"><p>a</p><p>b</p></div></div>');
		const debugRoot = debugDoc.getElementById('root')!;
		normalizeContent(debugRoot, { title: '' }, debugDoc, true);
		expect(debugRoot.querySelector('.wrapper')).not.toBeNull();

		const normalDoc = parseDocument('<div id="root"><div class="wrapper"><p>a</p><p>b</p></div></div>');
		const normalRoot = normalDoc.getElementById('root')!;
		normalizeContent(normalRoot, { title: '' }, normalDoc, false);
		expect(normalRoot.querySelector('.wrapper')).toBeNull();
	});

	test('behavior: normalizeContent removes empty elements in non-debug mode after a debug call', () => {
		const debugDoc = parseDocument('<div id="root"><p></p><p>keep</p></div>');
		normalizeContent(debugDoc.getElementById('root')!, { title: '' }, debugDoc, true);

		const normalDoc = parseDocument('<div id="root"><p></p><p>keep</p></div>');
		const normalRoot = normalDoc.getElementById('root')!;
		normalizeContent(normalRoot, { title: '' }, normalDoc, false);
		expect(normalRoot.querySelectorAll('p')).toHaveLength(1);
	});

	test('behavior: normalizeExtractorOutput debug mode keeps empty elements, non-debug drops them', () => {
		const debugDoc = parseDocument('<div id="root"><div></div><p>keep</p></div>');
		const debugRoot = debugDoc.getElementById('root')!;
		normalizeExtractorOutput(debugRoot, true);
		expect(debugRoot.querySelector('div')).not.toBeNull();

		const normalDoc = parseDocument('<div id="root"><div></div><p>keep</p></div>');
		const normalRoot = normalDoc.getElementById('root')!;
		normalizeExtractorOutput(normalRoot, false);
		expect(normalRoot.querySelector('div')).toBeNull();
	});
});
