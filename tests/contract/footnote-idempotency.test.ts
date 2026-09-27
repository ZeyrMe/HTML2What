import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { serializeHTML } from '../../src/utils/dom';
import { standardizeFootnotes } from '../../src/stages/normalize/footnotes';

const SOURCE_HTML =
	'<main>' +
	'<p>Intro<sup class="footnoteref"><a id="footnoteref-1" href="#footnote-1">1</a></sup></p>' +
	'<div class="footnotes"><h2>Footnotes</h2>' +
	'<ol><li id="footnote-1"><p>Body text. <a href="#footnoteref-1">↩</a></p></li></ol>' +
	'</div></main>';

function runTwice(doc: Document): { first: number; second: number; html: string } {
	const main = doc.querySelector('main');
	expect(main).not.toBeNull();
	const first = standardizeFootnotes(main!);
	const htmlAfterFirst = serializeHTML(main!);
	const second = standardizeFootnotes(main!);
	const htmlAfterSecond = serializeHTML(main!);
	return { first, second, html: htmlAfterSecond === htmlAfterFirst ? htmlAfterFirst : htmlAfterSecond };
}

describe('RFC-6201 Story C — standardizeFootnotes idempotency contract', () => {
	test('first call standardizes sources; second call over the standardized subtree is a 0-change no-op', () => {
		const { first, second, html } = runTwice(parseDocument(SOURCE_HTML));
		expect(first).toBe(1);
		// First-call behavior is preserved: canonical refs, section, backrefs.
		expect(html).toContain('<sup id="fnref:1"><a href="#fn:1">1</a></sup>');
		expect(html).toContain('<div id="footnotes">');
		expect(html).toContain('class="footnote-backref"');
		// Canonical semantics: a second call never re-appends or rewrites.
		expect(second).toBe(0);
	});

	test('a subtree without any footnotes is a no-op on both calls', () => {
		const doc = parseDocument('<main><p>Just prose.</p></main>');
		const main = doc.querySelector('main');
		expect(main).not.toBeNull();
		expect(standardizeFootnotes(main!)).toBe(0);
		expect(standardizeFootnotes(main!)).toBe(0);
		expect(serializeHTML(main!)).toContain('Just prose.');
	});

	test('an already-standardized subtree is untouched by a fresh call', () => {
		const standardized =
			'<main><p>Intro<sup id="fnref:1"><a href="#fn:1">1</a></sup></p>' +
			'<div id="footnotes"><ol>' +
			'<li class="footnote" id="fn:1"><p>Body text. <a class="footnote-backref" href="#fnref:1" title="return to article">↩</a></p></li>' +
			'</ol></div></main>';
		const doc = parseDocument(standardized);
		const main = doc.querySelector('main');
		expect(main).not.toBeNull();
		expect(standardizeFootnotes(main!)).toBe(0);
		expect(serializeHTML(main!)).toContain('<div id="footnotes">');
		expect(serializeHTML(main!)).not.toContain('<div class="footnotes">');
	});

	test('unconsumed footnote sources beside a canonical section still get standardized (fail-closed guard)', () => {
		const mixed =
			'<main><p>Intro<sup id="fnref:1"><a href="#fn:1">1</a></sup></p>' +
			'<div id="footnotes"><ol>' +
			'<li class="footnote" id="fn:1"><p>One.</p></li>' +
			'</ol></div>' +
			'<div class="footnotes"><ol><li id="footnote-2"><p>Two. <a href="#footnoteref-2">↩</a></p></li></ol></div>' +
			'</main>';
		const doc = parseDocument(mixed);
		const main = doc.querySelector('main');
		expect(main).not.toBeNull();
		// The leftover source list means the subtree is NOT already standardized.
		expect(standardizeFootnotes(main!)).toBe(1);
		expect(main!.querySelector('li#fn\\:2.footnote')).not.toBeNull();
	});

	test('multiple canonical-looking sections are consolidated instead of being mistaken for one completed pass', () => {
		const duplicateSections =
			'<main><p>Intro.</p>' +
			'<div id="footnotes"><ol><li class="footnote" id="fn:1"><p>One.</p></li></ol></div>' +
			'<div id="footnotes"><ol><li class="footnote" id="fn:2"><p>Two.</p></li></ol></div>' +
			'</main>';
		const doc = parseDocument(duplicateSections);
		const main = doc.querySelector('main');
		expect(main).not.toBeNull();

		expect(standardizeFootnotes(main!)).toBe(1);
		expect(main!.querySelectorAll('div#footnotes')).toHaveLength(1);
		expect(main!.querySelectorAll('div#footnotes > ol > li.footnote')).toHaveLength(2);
	});

	test('idempotency holds across DOM backends (linkedom and jsdom)', async () => {
		const { parseLinkedomHTML } = await import('../../src/utils/linkedom-compat');
		const linkedomDoc = parseLinkedomHTML(SOURCE_HTML);
		const linkedomMain = linkedomDoc.querySelector('main');
		expect(linkedomMain).not.toBeNull();
		expect(standardizeFootnotes(linkedomMain!)).toBe(1);
		const linkedomFirst = serializeHTML(linkedomMain!);
		expect(standardizeFootnotes(linkedomMain!)).toBe(0);
		expect(serializeHTML(linkedomMain!)).toBe(linkedomFirst);

		const { JSDOM, VirtualConsole } = await import('jsdom');
		const jsdomDoc = new JSDOM(SOURCE_HTML, {
			virtualConsole: new VirtualConsole()
		}).window.document;
		const jsdomMain = jsdomDoc.querySelector('main');
		expect(jsdomMain).not.toBeNull();
		expect(standardizeFootnotes(jsdomMain!)).toBe(1);
		const jsdomFirst = serializeHTML(jsdomMain!);
		expect(standardizeFootnotes(jsdomMain!)).toBe(0);
		expect(serializeHTML(jsdomMain!)).toBe(jsdomFirst);
		expect(jsdomFirst).toContain('<div id="footnotes">');
	});
});
