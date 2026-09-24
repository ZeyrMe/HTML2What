import { readFileSync } from 'node:fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { recoverFootnoteFamily } from '../../src/stages/recover/footnotes';
import { parseDocument } from '../helpers';
import { read, exportDocument } from '../../src/node';

const srcRoot = join(__dirname, '../../src');
const ROOT = __dirname.replace(/\/tests\/contract$/, '');

describe('RFC-6201 footnote family — LaTeXML footnote-mark switch', () => {
	test('removes ltx_note_outer spans and unwraps ltx_ref links with ref tags', () => {
		const document = parseDocument(
			'<div id="root"><span class="ltx_note_outer">footnotemark: 1</span>' +
				'<a class="ltx_ref" href="#bib"><span class="ltx_text ltx_ref_tag">[1]</span></a></div>'
		);
		const root = document.getElementById('root')!;
		const stats = recoverFootnoteFamily(root, document);
		expect(root.querySelector('span.ltx_note_outer')).toBeNull();
		expect(root.querySelector('a.ltx_ref')).toBeNull();
		expect(root.textContent).toContain('[1]');
		expect(root.textContent).not.toContain('footnotemark');
		expect(stats.processedCount).toBeGreaterThanOrEqual(2);
	});

	test('preserves ltx_ref links without a ref tag', () => {
		const document = parseDocument(
			'<div id="root"><a class="ltx_ref" href="#bib">plain reference</a></div>'
		);
		const root = document.getElementById('root')!;
		recoverFootnoteFamily(root, document);
		expect(root.querySelector('a.ltx_ref')).not.toBeNull();
		expect(root.textContent).toContain('plain reference');
	});

	test('is idempotent: a second pass is a no-op', () => {
		const document = parseDocument(
			'<div id="root"><span class="ltx_note_outer">footnotemark: 1</span>' +
				'<a class="ltx_ref" href="#bib"><span class="ltx_text ltx_ref_tag">[1]</span></a></div>'
		);
		const root = document.getElementById('root')!;
		const first = recoverFootnoteFamily(root, document);
		const before = root.innerHTML;
		const second = recoverFootnoteFamily(root, document);
		expect(root.innerHTML).toBe(before);
		expect(second.processedCount).toBe(0);
		expect(first.processedCount).toBeGreaterThan(0);
	});

	test('fail-closed: normalize no longer owns the LaTeXML footnote-mark cleanup', () => {
		const elementsSource = readFileSync(
			join(srcRoot, 'stages/normalize/elements.ts'),
			'utf8'
		);
		expect(elementsSource).not.toContain('ltx_note_outer');
		expect(elementsSource).not.toContain('ltx_ref');
		const footnotesSource = readFileSync(
			join(srcRoot, 'stages/recover/footnotes.ts'),
			'utf8'
		);
		expect(footnotesSource).toContain('span.ltx_note_outer');
		expect(footnotesSource).toContain('a.ltx_ref');
	});

	test('arXiv LaTeXML fixtures keep their cross-reference and footnote output', async () => {
		for (const name of [
			'issues--142-arxiv-multi-citations.html',
			'issues--143-arxiv-cross-references.html',
			'issues--144-arxiv-footnote-marks.html',
		]) {
			const html = readFileSync(`${ROOT}/tests/fixtures/${name}`, 'utf8');
			const result = await read(html, { url: 'https://example.test/arxiv' });
			if (result.status !== 'success') throw new Error(result.error.message);
			const exported = exportDocument(result.profile, { format: 'obsidian' });
			if (exported.status === 'failure') throw new Error(exported.error.message);
			expect(exported.output, name).not.toContain('footnotemark:');
		}
	});
});
