import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { serializeHTML } from '../../src/utils/dom';
import {
	FOOTNOTE_SECTION_RE,
	standardizeFootnotes
} from '../../src/stages/normalize/footnotes';

describe('RFC-6201 P6.1 — normalize-stage footnote contract', () => {
	test('the footnote pass is importable from the normalize stage boundary', () => {
		expect(typeof standardizeFootnotes).toBe('function');
		expect(FOOTNOTE_SECTION_RE).toBeInstanceOf(RegExp);
	});

	test('FOOTNOTE_SECTION_RE still matches loose footnote section headings', () => {
		for (const heading of [
			'Footnotes',
			'foot notes',
			'Footnote',
			'EndNotes',
			'end note',
			'Notes',
			'note',
			'References',
			'reference'
		]) {
			expect(FOOTNOTE_SECTION_RE.test(heading)).toBe(true);
		}
		for (const heading of [
			'Footnotes and further reading',
			'',
			'Notebook',
			'References list',
			'Footnotes2'
		]) {
			expect(FOOTNOTE_SECTION_RE.test(heading)).toBe(false);
		}
	});

	test('standardizeFootnotes output is unchanged after the module move', () => {
		const document = parseDocument(
			'<main>' +
				'<p>Intro<sup class="footnoteref"><a id="footnoteref-1" href="#footnote-1">1</a></sup></p>' +
				'<div class="footnotes"><h2>Footnotes</h2>' +
				'<ol><li id="footnote-1"><p>Body text. <a href="#footnoteref-1">↩</a></p></li></ol>' +
				'</div></main>'
		);
		const main = document.querySelector('main');
		expect(main).not.toBeNull();
		standardizeFootnotes(main!);
		const html = serializeHTML(main!);
		// Inline ref is renumbered to the fn:/fnref: contract, the definition is
		// moved into the standardized #footnotes section, and the backref link
		// points back at the inline reference.
		expect(html).toContain('<sup id="fnref:1"><a href="#fn:1">1</a></sup>');
		expect(html).toContain('<div id="footnotes">');
		expect(main!.querySelector('li#fn\\:1.footnote')).not.toBeNull();
		expect(html).toContain('Body text.');
		expect(html).toContain('class="footnote-backref"');
		expect(html).toContain('href="#fnref:1"');
	});

	test('recover pipeline owns the interleaved footnote step', () => {
		const stageSource = readFileSync(
			join(__dirname, '../../src/stages/recover/canonical-stage.ts'),
			'utf8'
		);
		const pipelineSource = readFileSync(
			join(__dirname, '../../src/stages/recover/pipeline.ts'),
			'utf8'
		);
		expect(stageSource).not.toContain('elements/footnotes');
		expect(stageSource).toContain('runRecoverPipeline');
		expect(pipelineSource).toContain("from '../normalize/footnotes'");
		expect(pipelineSource).toContain("'standardizeFootnotes'");
});
});
