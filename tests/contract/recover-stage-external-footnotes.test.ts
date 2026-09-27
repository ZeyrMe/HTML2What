import { describe, expect, test } from 'vitest';
import { adoptExternalFootnotes } from '../../src/stages/recover/footnotes';
import { parseDocument } from '../helpers';

/**
 * Canonical RFC-6201 recover-stage external footnote adoption contract.
 *
 * `adoptExternalFootnotes` takes the root (`Document | Element`) as an
 * explicit injected parameter — no session, host, or global document
 * dependency. Filtering contract: class/id must match /footnote/i, the
 * candidate must be disjoint from the main content subtree, and its
 * first heading must match FOOTNOTE_SECTION_RE.
 */

const URL = 'https://example.com/external-footnotes';

describe('RFC-6201 recover-stage external footnote adoption', () => {
	test('appends an external footnote section with a matching heading', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div class="footnotes"><h2>Footnotes</h2><ol><li id="fn1">Note one</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('.footnotes')!;
		expect(adoptExternalFootnotes(main, doc)).toBe(true);
		expect(main.lastElementChild).toBe(section);
		expect(main.textContent).toContain('Note one');
	});

	test('does not move a section already inside the main content', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main">
				<p>Body text.</p>
				<div class="footnotes" id="fn"><h3>Notes</h3><ol><li>Inner note</li></ol></div>
			</article>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('#fn')!;
		const before = section.previousElementSibling;
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(section.parentElement).toBe(main);
		expect(section.previousElementSibling).toBe(before);
	});

	test('does not move a section that contains the main content', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<div class="footnote-wrapper"><h2>Footnotes</h2>
				<article id="main"><p>Body text.</p></article>
			</div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const wrapper = doc.querySelector('.footnote-wrapper')!;
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(wrapper.contains(main)).toBe(true);
		expect(main.parentElement).toBe(wrapper);
	});

	test('does not move a matching section without a heading', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div class="footnotes"><ol><li>No heading note</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('.footnotes')!;
		const parent = section.parentElement;
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(section.parentElement).toBe(parent);
		expect(main.contains(section)).toBe(false);
	});

	test('does not move a matching section whose heading is not a footnote heading', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div id="page-footnote-area"><h2>See also</h2><ol><li>Other note</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('#page-footnote-area')!;
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(main.contains(section)).toBe(false);
	});

	test('accepts an Element root in addition to a Document root', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<div id="page">
				<article id="main"><p>Body text.</p></article>
				<section class="footnote"><h2>References</h2><ol><li id="fn9">Ref note</li></ol></section>
			</div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('section.footnote')!;
		expect(adoptExternalFootnotes(main, doc.querySelector('#page')!)).toBe(true);
		expect(main.lastElementChild).toBe(section);
	});

	test('declines when the root is the main content itself', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div class="footnotes"><h2>Footnotes</h2><ol><li>Orphan note</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('.footnotes')!;
		expect(adoptExternalFootnotes(main, main)).toBe(false);
		expect(main.contains(section)).toBe(false);
	});

	test('is idempotent: repeated calls never duplicate adopted sections', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div class="footnotes"><h2>Footnotes</h2><ol><li>Only once</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		expect(adoptExternalFootnotes(main, doc)).toBe(true);
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(adoptExternalFootnotes(main, doc)).toBe(false);
		expect(main.querySelectorAll('.footnotes')).toHaveLength(1);
		expect(doc.querySelectorAll('.footnotes')).toHaveLength(1);
	});

	test('fail-closed: declines a root from a different document without touching the DOM', () => {
		const docA = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
		</body></html>`, URL);
		const docB = parseDocument(`<!doctype html><html><body>
			<div class="footnotes"><h2>Footnotes</h2><ol><li>Foreign note</li></ol></div>
		</body></html>`, URL);
		const main = docA.querySelector('#main')!;
		const section = docB.querySelector('.footnotes')!;
		const parent = section.parentElement;
		expect(adoptExternalFootnotes(main, docB)).toBe(false);
		expect(section.parentElement).toBe(parent);
		expect(main.contains(section)).toBe(false);
	});

	test('fail-closed: declines a null root without touching the DOM', () => {
		const doc = parseDocument(`<!doctype html><html><body>
			<article id="main"><p>Body text.</p></article>
			<div class="footnotes"><h2>Footnotes</h2><ol><li>Orphan note</li></ol></div>
		</body></html>`, URL);
		const main = doc.querySelector('#main')!;
		const section = doc.querySelector('.footnotes')!;
		const maybeRoot: Document | Element | null = null;
		expect(adoptExternalFootnotes(main, maybeRoot!)).toBe(false);
		expect(section.parentElement).toBe(doc.body);
		expect(main.contains(section)).toBe(false);
	});
});
