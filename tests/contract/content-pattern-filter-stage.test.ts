import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createRemovalDiagnosticsSink } from '../../src/diagnostics/removal-sink';
import {
	removeByContentPattern,
	removeEyebrowLabel
} from '../../src/stages/filter/content-patterns';
import { parseDocument } from '../helpers';

const srcRoot = join(__dirname, '../../src');

/**
 * RFC-6201 Story C batch — content-pattern removal ownership.
 *
 * The legacy content-pattern / eyebrow removal algorithm moved verbatim from
 * `src/removals/content-patterns.ts` (zero remaining consumers) into the
 * filter-stage module `src/stages/filter/content-patterns.ts`. The filter
 * port keeps only canonical input wiring: same `removeEyebrowLabel` /
 * `removeByContentPattern` profile step keys, same `removeContentPatterns`
 * gate, same ordering, media/mainContent/footnote/code protection and
 * diagnostics.
 */

const longProse = Array.from({ length: 5 }, (_, i) =>
	`<p>Paragraph ${i} of ordinary article prose that keeps going long enough to establish a real content body for the boundary heuristics used by the removal passes.</p>`
).join('');

// >300 words so the trailing thin-section totalWords gate opens.
const thickProse = Array.from({ length: 18 }, (_, i) =>
	`<p>Paragraph ${i} of ordinary article prose that keeps going long enough to establish a real content body for the boundary heuristics used by the removal passes.</p>`
).join('');

describe('RFC-6201 boilerplate/trailing-non-content sub-block (Story C narrow batch)', () => {
	test('boilerplate sub-block uses local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove boilerplate sentences and trailing non-content.');
		const end = source.indexOf('// Remove "Related posts" / "Read next" / "About the Author" sections', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasAncestorElement');
	});

	test('boilerplate sub-block removes trailing boilerplate and cascades to following siblings', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<p>Comments</p><p>Promo teaser card</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		const main = doc.querySelector('#main')!;
		expect(main.textContent).not.toContain('Comments');
		expect(main.textContent).not.toContain('Promo teaser');
		expect(main.textContent).toContain('Paragraph 4');
		expect(sink.snapshot().map((e) => e.reason)).toContain('boilerplate text');
	});

	test('boilerplate sub-block protects pre/code subtrees', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<pre><span>Comments</span></pre></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('pre span')!.textContent).toBe('Comments');
	});

	test('boilerplate sub-block is root-scoped: pre/code ancestors above the filter root do not shield', () => {
		const doc = parseDocument(
			`<code><div id="main"><h1>Title</h1>${longProse}<span>Comments</span></div></code>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main span')).toBeNull();
	});

	test('boilerplate sub-block works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<p>Comments</p><p>Promo teaser card</p>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.textContent).not.toContain('Comments');
		expect(main.textContent).not.toContain('Promo teaser');
	});
});

describe('RFC-6201 related heading / orphan intro / card grid sub-block (Story C narrow batch)', () => {
	test('checks each independent recommendation block after a local removal', () => {
		const grid = (id: string): string => `<div id="${id}"><div>` +
			`<article><a href="/${id}/one"><img src="/one.png" alt="One"></a></article>` +
			`<article><a href="/${id}/two"><img src="/two.png" alt="Two"></a></article></div></div>`;
		const doc = parseDocument(`<div id="main"><h1>Title</h1>${longProse}` +
			'<section id="related-one"><h2>Related posts</h2><a href="/one">First post</a></section>' +
			'<section id="related-two"><h2>Read next</h2><a href="/two">Second post</a></section>' +
			grid('grid-one') + grid('grid-two') + '<figure id="kept"><img src="/body.png"></figure></div>');
		const main = doc.querySelector('#main');
		if (!main) throw new Error('main missing');
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.querySelector('#related-one, #related-two, #grid-one, #grid-two')).toBeNull();
		expect(main.querySelector('#kept')).not.toBeNull();
		expect(main.textContent).toContain('Paragraph 4');
		expect(sink.snapshot().filter(event => event.reason === 'related post cards')).toHaveLength(2);
	});

	test.each([1, 3])('keeps repeated article listings with %i prose summaries', summaries => {
		const cards = ['first', 'second', 'third'].map((id, index) => `<article><h2><a href="/${id}">${id} article</a></h2>` +
			`<img src="/${id}.png">${index < summaries ? '<p>A self-contained summary of this article with independently useful prose.</p>' : ''}</article>`).join('');
		const doc = parseDocument(`<div id="main"><h1>Title</h1>${longProse}<section><div id="listing">${cards}</div></section></div>`);
		const main = doc.querySelector('#main');
		if (!main) throw new Error('main missing');
		removeByContentPattern(main, 'https://example.com/post', 'Title', '');
		expect(main.querySelectorAll('#listing article')).toHaveLength(3);
	});

	const startMarker = '// Remove "Related posts" / "Read next" / "About the Author" sections';
	const endMarker = '// Remove newsletter signup sections identified by their text content.';

	function sliceSubBlock(): string {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf(startMarker);
		const end = source.indexOf(endMarker, start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		return source.slice(start, end);
	}

	test('sub-block uses stage-local traversal, not selector scans', () => {
		const body = sliceSubBlock();
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(mainContent, isTrailingLinkHeadingElement)');
		expect(body).toContain('collectDescendantElements(mainContent, isParagraphElement)');
		expect(body).toContain('hasDescendantElement(el, isContentElement)');
		expect(body).toContain('hasDescendantElement(c, isImageOrPictureElement)');
		expect(body).toContain('hasDescendantElement(c, isCardGridHeadingElement)');
		expect(body).toContain('hasDescendantElement(c, isLinkWithHref)');
		expect(body).toContain('collectDescendantElements(el, isImageOrPictureElement)');
		expect(body).toContain('hasFollowingProse(target, mainContent)');
		expect(body).toContain('precedingProseWords(el, mainContent)');
		expect(body).toContain('walkUpIsolated');
	});

	test('removes a heading-introduced related section without granting deletion of following siblings', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<section><h2>Related posts</h2><div><article><a href="/one"><img src="/one.png" alt="One"></a><h3>First post</h3></article><article><a href="/two"><img src="/two.png" alt="Two"></a><h3>Second post</h3></article></div></section><p>Share this article</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		const main = doc.querySelector('#main')!;
		expect(main.textContent).not.toContain('Related posts');
		expect(main.textContent).not.toContain('First post');
		expect(main.textContent).toContain('Share this article');
		expect(main.textContent).toContain('Paragraph 3');
		expect(sink.snapshot().map((e) => e.reason)).toContain('inline related content section');
	});

	test('removes a mid-article injected related-stories block but keeps following prose', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div class="injected"><h2>Related Stories</h2><div><article><a href="/one"><img src="/one.png" alt="One"></a></article><article><a href="/two"><img src="/two.png" alt="Two"></a></article></div></div><p>Paragraph after the injected block with enough words to count as substantial following prose for the heuristic gate that separates trailing sections from mid-article ones.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		const main = doc.querySelector('#main')!;
		expect(main.textContent).not.toContain('Related Stories');
		expect(main.textContent).toContain('Paragraph after the injected block');
		const events = sink.snapshot().filter((e) => e.reason === 'inline related content section');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('keeps a non-CTA related heading that is a direct child of the filter root', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<h2>Related posts</h2></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main h2')!.textContent).toBe('Related posts');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('related content section');
	});

	test('removes a trailing CTA heading that is a direct child of the filter root', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<h2>Subscribe</h2><p>Get the newsletter</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		const main = doc.querySelector('#main')!;
		expect(main.textContent).not.toContain('Subscribe');
		expect(main.textContent).toContain('Paragraph 4');
	});

	test('removes an orphan "For more on..." intro paragraph after substantial content', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<p>For more on this topic, visit our archive.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main')!.textContent).not.toContain('For more on');
		const events = sink.snapshot().filter((e) => e.reason === 'related content intro');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('keeps long or content-bearing "For more on..." paragraphs', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<p id="long">For more on this topic, you can read the extended coverage published earlier this year, which walks through the full history in far greater detail.</p><p id="media">For more on this, see <img src="/chart.png" alt="chart">.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#long')).not.toBeNull();
		expect(doc.querySelector('#media')).not.toBeNull();
	});

	test('removes a headingless related card grid via the document-order link fallback', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="list"><div class="grid"><article><a href="/one"><img src="/one.png" alt="One"></a></article><article><a href="/two"><img src="/two.png" alt="Two"></a></article><article><a href="/three"><img src="/three.png" alt="Three"></a></article></div></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#list')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'related post cards');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('keeps an illustrative multi-image row when article prose follows it', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="row"><div class="grid"><div><a href="/one"><img src="/one.png" alt="One"></a></div><div><a href="/two"><img src="/two.png" alt="Two"></a></div></div></div><p>Closing prose paragraph that carries well over twenty-five words of ordinary article text after the image row so the mid-article guard rejects removal of the surrounding section.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#row')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('related post cards');
	});

	test.each([
		'<p>Short article continuation.</p><p>Another brief paragraph.</p>',
		'<section><p>Short article continuation.</p><p>Another brief paragraph.</p></section>',
		'<p>Short article continuation. Another brief paragraph.</p>',
	])('removes an injected card grid locally regardless of paragraph splitting: %s', tail => {
		const doc = parseDocument(`<div id="main"><h1>Title</h1>${longProse}` +
			'<p id="before">Brief context before the injection.</p><div id="injection"><div class="grid">' +
			'<article><a href="/one"><img src="/one.png"></a><h3>One</h3></article>' +
			'<article><a href="/two"><img src="/two.png"></a><h3>Two</h3></article>' +
			`</div></div>${tail}<figure><img src="/diagram.png"><figcaption>Body illustration.</figcaption></figure></div>`);
		const main = doc.querySelector('#main')!;
		removeByContentPattern(main, 'https://example.com/post', 'Title', '');
		expect(doc.querySelector('#injection')).toBeNull();
		expect(doc.querySelector('#before')?.textContent).toBe('Brief context before the injection.');
		expect(main.textContent).toContain('Short article continuation.');
		expect(main.textContent).toContain('Another brief paragraph.');
		expect(main.querySelector('img')?.getAttribute('src')).toBe('/diagram.png');
	});

	test('related section removal does not cascade beyond its ancestor branch', () => {
		const doc = parseDocument(`<div id="main"><h1>Title</h1>${longProse}` +
			'<div><section><h2>Related stories</h2><a href="/one">Other story</a></section></div>' +
			'<p id="tail">Brief independent continuation.</p></div>');
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '');
		expect(doc.querySelector('#tail')?.textContent).toBe('Brief independent continuation.');
	});
});

describe('RFC-6201 newsletter signup sections sub-block (Story C narrow batch)', () => {
	test('newsletter signup sections sub-block uses local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove newsletter signup sections identified by their text content.');
		const end = source.indexOf('// Remove newsletter signup lists', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('isNewsletterElement(el, 60)');
		expect(body).toContain('hasAncestorElement(');
		expect(body).toContain('parentElement');
		expect(body).toContain("reason: 'newsletter signup'");
	});

	test('newsletter signup sections sub-block removes a signup div with diagnostics', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<div>Subscribe to our newsletter</div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect([...doc.querySelectorAll('div:not(#main)')].map((d) => d.textContent?.trim())).toEqual([]);
		const events = sink.snapshot().filter((e) => e.reason === 'newsletter signup');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('newsletter signup sections sub-block protects nested pre/code subtrees', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<pre><div>Subscribe to our newsletter</div></pre></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('pre div')!.textContent).toContain('Subscribe');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('newsletter signup');
	});

	test('newsletter signup sections sub-block is root-scoped: pre/code ancestors above the filter root do not shield', () => {
		const doc = parseDocument(
			`<code><div id="main"><h1>Title</h1>${longProse}<section>Subscribe to our newsletter</section></div></code>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main section')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('newsletter signup');
	});

	test('newsletter signup sections sub-block works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<div>Subscribe to our newsletter</div>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect([...main.querySelectorAll('div')].map((d) => d.textContent?.trim())).toEqual([]);
		expect(sink.snapshot().map((e) => e.reason)).toContain('newsletter signup');
	});

	test('newsletter signup sections sub-block walks up to the thin wrapper before removing', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<aside><div>Subscribe to our newsletter</div></aside></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('aside')).toBeNull();
	});
});

describe('RFC-6201 newsletter signup lists sub-block (Story C narrow batch)', () => {
	test('newsletter signup lists sub-block uses local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove newsletter signup lists');
		const end = source.indexOf('// Remove author/contact info blocks near the end of content.', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('isNewsletterElement(el, 30)');
		expect(body).toContain("reason: 'newsletter signup list'");
		expect(body).toContain('collectDescendantElements(');
	});

	test('newsletter signup lists sub-block removes a signup ul with diagnostics', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<ul><li><a>Sign up to our newsletters for the latest analysis delivered every weekday morning</a></li><li><a>Subscribe for email alerts and breaking news updates as they happen</a></li></ul></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main ul')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'newsletter signup list');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('newsletter signup lists sub-block keeps a non-newsletter list', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<ul><li>Plain bullet point that is long enough with several words to look like ordinary content prose.</li><li>Another plain bullet point with plenty of words so the metadata heuristic skips it.</li></ul></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main ul')!.textContent).toContain('Plain bullet point');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('newsletter signup list');
	});

	test('newsletter signup lists sub-block is root-scoped: a ul outside the filter root survives', () => {
		const doc = parseDocument(
			`<section><div id="main"><h1>Title</h1>${longProse}</div><ul><li>Sign up to our newsletters for the latest analysis delivered every weekday morning</li><li>Subscribe for email alerts and breaking news updates as they happen</li></ul></section>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('section > ul')!.textContent).toContain('Sign up');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('newsletter signup list');
	});

	test('newsletter signup lists sub-block works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<ul><li><a>Sign up to our newsletters for the latest analysis delivered every weekday morning</a></li></ul>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.querySelector('ul')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('newsletter signup list');
	});
});

describe('RFC-6201 filter-stage content-pattern removal ownership', () => {
	test('breadcrumb family uses local traversal for list, link, and forbidden-content checks', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('function isBreadcrumbList');
		const end = source.indexOf('const EYEBROW_FORBIDDEN_TAGS', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
	});

	test('promotional banner family uses local heading, link, and media checks', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove promotional block');
		const end = source.indexOf('// Remove hero header blocks', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('firstDescendantElement');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
	});

	test('eyebrow and hero-header families use local descendant traversal', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const heroStart = source.indexOf('function removeHeroHeader');
		const heroEnd = source.indexOf('function isBreadcrumbList', heroStart);
		const eyebrowStart = source.indexOf('export function removeEyebrowLabel');
		const eyebrowEnd = source.indexOf('export function removeByContentPattern', eyebrowStart);
		expect(heroStart).toBeGreaterThan(-1);
		expect(heroEnd).toBeGreaterThan(heroStart);
		expect(eyebrowStart).toBeGreaterThan(-1);
		expect(eyebrowEnd).toBeGreaterThan(eyebrowStart);
		for (const body of [source.slice(heroStart, heroEnd), source.slice(eyebrowStart, eyebrowEnd)]) {
			expect(body).not.toMatch(/querySelector(?:All)?\(/);
			expect(body).not.toContain('.closest(');
			expect(body).toContain('collectDescendantElements');
			expect(body).toContain('hasDescendantElement');
		}
	});

	test('metadata single-pass loop uses local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('const candidates =');
		const end = source.indexOf('// Remove standalone time/date elements', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
		expect(body).toContain('hasAncestorElement');
	});

	test('metadata single-pass protects pre/code subtrees bounded by the filter root', () => {
		const doc = parseDocument(
			`<div id="main"><pre><span>Current time in</span></pre>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('pre span')!.textContent).toBe('Current time in');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('timezone widget');
	});

	test('metadata single-pass ignores pre/code ancestors above the filter root (root exclusion)', () => {
		const doc = parseDocument(
			`<pre><code><div id="main"><span>Current time in</span>${longProse}</div></code></pre>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#main span')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('timezone widget');
	});

	test('metadata single-pass removes category badges and honors document order for bylines', () => {
		const doc = parseDocument(
			`<div id="main"><div><a href="/cat"><img src="badge.png">Politics</a></div><h1>Title</h1>` +
			`<span>By First Author</span><span>By Second Author</span>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		const reasons = sink.snapshot().map((e) => e.reason);
		expect(reasons).toContain('category badge');
		expect(reasons).toContain('author byline');
		// Document order: only the first byline is removed (bylineFound latch)
		expect(doc.querySelector('span')!.textContent).toBe('By Second Author');
	});

	test('metadata single-pass removes read-time metadata with a date and no block children', () => {
		const doc = parseDocument(
			`<div id="main"><span>Mar 4th 2026 | 3 min read</span>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('span')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('read time metadata');
	});

	test('legacy removals module is deleted and the port imports the stage module', () => {
		expect(existsSync(join(srcRoot, 'removals/content-patterns.ts'))).toBe(false);
		expect(!existsSync(join(srcRoot, 'stages/ports.ts'))).toBe(true);
		const stage = readFileSync(join(srcRoot, 'stages/filter/canonical-stage.ts'), 'utf8');
		const pipeline = readFileSync(join(srcRoot, 'stages/filter/pipeline.ts'), 'utf8');
		expect(stage).toContain("from './pipeline'");
		expect(pipeline).toContain("from './content-patterns'");
		expect(pipeline).toContain("'removeEyebrowLabel'");
		expect(pipeline).toContain("'removeByContentPattern'");
		expect(pipeline).toContain('input.options.removeContentPatterns');
		// both gates reuse the same removeContentPatterns option
		expect(pipeline.match(/input\.options\.removeContentPatterns/g)).toHaveLength(2);
	});

	test('removeEyebrowLabel removes a short category label preceding the h1', () => {
		const doc = parseDocument(
			`<div id="main"><span>Blog post</span><h1>Title</h1><p>Body prose that follows the heading.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeEyebrowLabel(doc.querySelector('#main')!, sink);
		expect(doc.querySelector('span')).toBeNull();
		expect(doc.querySelector('h1')!.textContent).toBe('Title');
		const events = sink.snapshot();
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeEyebrowLabel');
		expect(events[0]!.reason).toBe('eyebrow label');
	});

	test('removeEyebrowLabel keeps long or punctuated preceding elements', () => {
		const doc = parseDocument(
			`<div id="main"><p>This is a long introductory sentence with punctuation, far beyond eyebrow length.</p><h1>Title</h1><p>Body.</p></div>`
		);
		removeEyebrowLabel(doc.querySelector('#main')!);
		expect(doc.querySelector('p')!.textContent).toContain('long introductory');
	});

	test('removeByContentPattern removes standalone boundary date metadata', () => {
		const doc = parseDocument(
			`<div id="main"><time>Mar 4th, 2026</time>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).toBeNull();
		expect(doc.querySelectorAll('p').length).toBe(5);
		const reasons = sink.snapshot().map((e) => e.reason);
		expect(reasons).toContain('standalone date metadata');
		expect(sink.snapshot().every((e) => e.step === 'removeByContentPattern')).toBe(true);
	});

	test('removeByContentPattern removes a shallow breadcrumb list before the article', () => {
		const doc = parseDocument(
			`<div id="main"><ul><li><a href="/">Home</a></li><li><a href="/blog">Blog</a></li><li>Current article</li></ul><h1>Title</h1>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/blog/post', 'Title', '', sink);
		expect(doc.querySelector('ul')).toBeNull();
		expect(sink.snapshot().map(event => event.reason)).toContain('breadcrumb navigation list');
	});

	test('removeByContentPattern removes a pre-heading promotional banner link', () => {
		const doc = parseDocument(
			`<div id="main"><a href="/invite"><div>You're Invited</div></a><h1>Title</h1>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('a[href="/invite"]')).toBeNull();
		expect(sink.snapshot().map(event => event.reason)).toContain('promotional banner link');
	});

	test('removeByContentPattern removes newsletter signup sections', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<div>Subscribe to our newsletter</div></div>`
		);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '');
		const divs = [...doc.querySelectorAll('div:not(#main)')];
		expect(divs.map((d) => d.textContent?.trim())).toEqual([]);
	});

	test('removeByContentPattern truncates trailing boilerplate but preserves #footnotes', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<p>This article originally appeared in The Old Paper Magazine.</p><section id="footnotes"><ol><li><p>A footnote with enough words to look like real content.</p></li></ol></section></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#footnotes')).not.toBeNull();
		expect([...doc.querySelectorAll('p')].map((p) => p.textContent)).not.toContain(
			expect.stringContaining('originally appeared')
		);
		const reasons = sink.snapshot().map((e) => e.reason);
		expect(reasons).toContain('boilerplate text');
	});

	test('removeByContentPattern protects code subtrees and mid-content media', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<pre><code>Thank you for joining our community of readers</code></pre>` +
			`<p>Embedded media <audio src="episode.mp3"></audio> inside a paragraph with plenty of surrounding prose words so the player stays part of the article body and is never mistaken for a widget.</p></div>`
		);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '');
		expect(doc.querySelector('code')!.textContent).toContain('our community');
		expect(doc.querySelector('audio')).not.toBeNull();
	});

	test('audio-widget and ToC sub-blocks use local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const audioStart = source.indexOf("// Remove \"Listen to this article\"");
		const tocEnd = source.indexOf('const candidates =', audioStart);
		expect(audioStart).toBeGreaterThan(-1);
		expect(tocEnd).toBeGreaterThan(audioStart);
		const body = source.slice(audioStart, tocEnd);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
		expect(body).toContain('isInsideFootnotes');
	});

	test('removeByContentPattern removes an audio widget with a nested <source> element', () => {
		const doc = parseDocument(
			`<div id="main"><div><p>Listen to this article</p><audio><source src="tts.mp3" type="audio/mpeg"></audio></div><h1>Title</h1>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('audio')).toBeNull();
		expect(doc.querySelector('h1')!.textContent).toBe('Title');
		expect(sink.snapshot().map((e) => e.reason)).toContain('audio player widget');
	});

	test('removeByContentPattern removes a top table of contents with heading and HR frame', () => {
		const doc = parseDocument(
			`<div id="main"><hr><h2>Contents</h2><ul><li><a href="#a">Section A</a></li><li><a href="#b">Section B</a></li><li><a href="#c">Section C</a></li></ul><hr><h2 id="a">Section A</h2>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('ul')).toBeNull();
		expect(doc.querySelectorAll('hr')).toHaveLength(0);
		const reasons = sink.snapshot().map((e) => e.reason);
		expect(reasons).toContain('table of contents heading');
		expect(reasons).toContain('table of contents');
		expect(doc.querySelector('#a')).not.toBeNull();
	});

	test('removeByContentPattern keeps a list inside #footnotes regardless of anchor links', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<section id="footnotes"><ol><li><a href="#f1">Note 1</a></li><li><a href="#f2">Note 2</a></li><li><a href="#f3">Note 3</a></li></ol></section></div>`
		);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '');
		expect(doc.querySelector('#footnotes ol')).not.toBeNull();
	});

	test('removeByContentPattern keeps a list containing real content elements (e.g. images)', () => {
		const doc = parseDocument(
			`<div id="main"><ul><li><a href="#a">Link A</a></li><li><a href="#b">Link B</a></li><li><a href="#c">Link C</a></li><li><img src="chart.png"> A longer caption sentence so this is not treated as a metadata list.</li></ul>${longProse}</div>`
		);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '');
		expect(doc.querySelector('ul')).not.toBeNull();
	});

	test('boundary time block uses stage-local childNodes traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf("// Remove standalone time/date elements");
		const end = source.indexOf('// Remove blog post metadata lists', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(mainContent, isTimeElement)');
		expect(body).toContain('parentElement');
	});

	test('boundary time block removes a standalone time at the end of content', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<time>Mar 4th, 2026</time></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).toBeNull();
		expect(doc.querySelectorAll('p').length).toBe(5);
		const events = sink.snapshot().filter((e) => e.reason === 'boundary date element');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('boundary time block removes a p-only wrapper around a time', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<p><time>Mar 4th, 2026</time></p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).toBeNull();
		expect(doc.querySelectorAll('#main > p').length).toBe(5);
		expect(sink.snapshot().map((e) => e.reason)).toContain('boundary date element');
	});

	test('boundary time block walks up inline formatting wrappers only', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<span><em><time>Mar 4th, 2026</time></em></span></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).toBeNull();
		expect(doc.querySelector('span')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('boundary date element');
	});

	test('boundary time block preserves inline time inside prose (issue #136)', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<p>As we already noted <time>Mar 4th, 2026</time> in an earlier installment of this ongoing series, the trends described here kept climbing steadily each quarter.</p>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('boundary date element');
	});

	test('boundary time block preserves a time with more than 10 words at the boundary', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<time>Mar 4th, 2026 with a very long caption that keeps going past the word gate</time></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('boundary date element');
	});

	test('boundary time block preserves a short time deeper than 200 chars from both boundaries', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}${longProse}<div><time>Mar 4th, 2026</time></div>${longProse}${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('time')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('boundary date element');
	});

	test('boundary time block removes start and end times in document order', () => {
		const doc = parseDocument(
			`<div id="main"><time>Tag first edition</time>${longProse}<time>Mar 4th, 2026</time></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelectorAll('time')).toHaveLength(0);
		const boundary = sink.snapshot().filter((e) => e.reason === 'boundary date element');
		expect(boundary).toHaveLength(2);
		expect(boundary[0]!.text).toBe('Tag first edition');
		expect(boundary[1]!.text).toBe('Mar 4th, 2026');
	});

	test('metadata list block uses stage-local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove blog post metadata lists');
		const end = source.indexOf('// Remove section breadcrumbs', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(mainContent');
		expect(body).toContain('isInsideFootnotes(list, mainContent)');
		expect(body).toContain('isListItem(el)');
	});

	test('metadata list block removes a short ul of label+value pairs at the start', () => {
		const doc = parseDocument(
			`<div id="main"><ul><li>Mar 4th, 2026</li><li>6 min read</li></ul>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('ul')).toBeNull();
		expect(doc.querySelectorAll('p').length).toBe(5);
		const events = sink.snapshot().filter((e) => e.reason === 'blog metadata list');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('short outlines and nested lists are content even at document boundaries', () => {
		const doc = parseDocument(`<div id="main"><ul><li>First step</li><li>Second step</li></ul>${longProse}<ol><li>Chapter One<ol><li>Section One</li><li>Section Two</li></ol></li><li>Chapter Two</li></ol></div>`);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelectorAll('ul, ol')).toHaveLength(3);
		expect(doc.querySelector('#main')!.textContent).toContain('Section Two');
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('blog metadata list');
	});

	test('metadata list block collects lists through nested wrappers in document order', () => {
		const doc = parseDocument(
			`<div id="main"><ol><li>Filed under News</li><li>Tagged meta</li></ol>${longProse}<div><section><ul><li>6 min read</li><li>By YunFeng Tanaka</li></ul></section></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelectorAll('ul, ol')).toHaveLength(0);
		const events = sink.snapshot().filter((e) => e.reason === 'blog metadata list');
		expect(events).toHaveLength(2);
	});

	test('metadata list block removes a single-item dl but not single-item ul', () => {
		const doc = parseDocument(
			`<div id="main"><dl><dd>YunFeng \u00b7 @yunfeng</dd></dl>${longProse}<ul><li>Just one short item</li></ul></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('dl')).toBeNull();
		expect(doc.querySelector('ul')).not.toBeNull();
	});

	test('metadata list block skips a list inside #footnotes via parent-walk bounded by root', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<div id="footnotes"><ul><li>See note one</li><li>See note two</li></ul></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#footnotes ul')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('blog metadata list');
	});

	test('metadata list block preserves a content list introduced by a heading wrapper or colon', () => {
		const doc = parseDocument(
			`<div id="main">${longProse}<p>Ingredients:</p><ul><li>Flour and water mix</li><li>Salt to taste ratio</li></ul><div class="markdown-heading"><h2>Notes</h2></div><ol><li>First observed fact</li><li>Second observed fact</li></ol></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelectorAll('ul, ol')).toHaveLength(2);
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('blog metadata list');
	});

	test('metadata list block preserves a list with sentence-ending items or too many words', () => {
		const doc = parseDocument(
			`<div id="main"><ul><li>Mar 4th, 2026 settled everything.</li><li>6 min read was needed.</li></ul>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('ul')).not.toBeNull();
	});

	test('trailing external-link-list block uses stage-local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove trailing external link lists');
		const end = source.indexOf('// Remove trailing "related posts" blocks', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(mainContent, isTrailingLinkHeadingElement)');
		expect(body).toContain('Array.from(list.children).filter(isListItem)');
		expect(body).toContain('collectDescendantElements(item, isLinkWithHref)');
		expect(body).toContain('hasTrailingMeaningfulContent(list, mainContent)');
	});

	test('trailing external-link-list block removes heading + off-site list at content end', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<h3>Our favorite gear</h3><ul><li><a href="https://shop.example.org/item1">Item one</a></li><li><a href="https://shop.example.org/item2">Item two</a></li></ul></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://blog.example.com/post', 'Title', '', sink);
		expect(doc.querySelector('h3')).toBeNull();
		expect(doc.querySelector('ul')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'trailing external link list');
		expect(events.length).toBeGreaterThanOrEqual(2);
		expect(events.every((e) => e.step === 'removeByContentPattern')).toBe(true);
	});

	test('trailing external-link-list block keeps lists followed by meaningful content', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<h3>Our favorite gear</h3><ul><li><a href="https://shop.example.org/item1">Item one</a></li><li><a href="https://shop.example.org/item2">Item two</a></li></ul><p>Closing prose paragraph that makes the section non-trailing for the heuristic.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://blog.example.com/post', 'Title', '', sink);
		expect(doc.querySelector('h3')).not.toBeNull();
		expect(doc.querySelector('ul')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing external link list');
	});

	test('breadcrumb back-navigation block uses stage-local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('const urlPath = parsedPageUrl');
		const end = source.indexOf('// Remove trailing external link lists', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(mainContent, isBreadcrumbCandidateElement)');
		expect(body).toContain('firstDescendantElement(mainContent, isBreadcrumbHeadingElement)');
		expect(body).toContain('hasDescendantElement(el, isProseBlockElement)');
		expect(body).toContain('hasAncestorElement(el, mainContent, isParagraphElement)');
		expect(body).toContain('parentElement');
	});

	test('breadcrumb back-navigation block removes a wrapper with a parent-path link', () => {
		const doc = parseDocument(
			`<div id="main"><div><a href="/blog">Back to blog</a></div><h1>Title</h1>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/blog/post', 'Title', '', sink);
		expect(doc.querySelector('a[href="/blog"]')).toBeNull();
		// Both the short wrapper and the detached bare anchor are recorded
		// (detached elements still have a non-null parentNode).
		const events = sink.snapshot().filter((e) => e.reason === 'section breadcrumb');
		expect(events.length).toBeGreaterThanOrEqual(1);
		expect(events.every((e) => e.step === 'removeByContentPattern')).toBe(true);
	});

	test('breadcrumb back-navigation block removes a bare anchor before the first heading', () => {
		const doc = parseDocument(
			`<div id="main"><div><a href="../index.html">\u2191 Index</a></div><h2>Section title</h2>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/articles/hensels', 'Title', '', sink);
		expect(doc.querySelector('a')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('section breadcrumb');
	});

	test('breadcrumb back-navigation block keeps prose links in paragraphs after the first heading', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<p>Read <a href="/blog">the archive</a> for a much deeper dive into the background material that first motivated this whole series of articles.</p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/blog/post', 'Title', '', sink);
		expect(doc.querySelector('a[href="/blog"]')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('section breadcrumb');
	});

	test('breadcrumb back-navigation block keeps links that are not parent paths', () => {
		const doc = parseDocument(
			`<div id="main"><div><a href="/about">About</a></div><h1>Title</h1>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/blog/post', 'Title', '', sink);
		expect(doc.querySelector('a[href="/about"]')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('section breadcrumb');
	});

	test('trailing related-posts block uses stage-local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove trailing "related posts" blocks');
		const end = source.indexOf('// Remove trailing thin sections', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('mainContent.lastElementChild');
		expect(body).toContain("['HR', 'BR']");
		expect(body).toContain("['SECTION', 'DIV', 'ASIDE']");
		expect(body).toContain('collectDescendantElements(p, isLinkWithHref)');
		expect(body).toContain("reason: 'trailing related posts block'");
	});

	test('trailing related-posts block removes a link-dense paragraph section at the end', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<section><p><a href="/post/one">First related post</a> <a href="/cat/news">News</a></p><p><a href="/post/two">Second related post</a> <a href="/cat/meta">Meta</a></p></section></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('section')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'trailing related posts block');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('trailing related-posts block skips past trailing HR/BR boundaries', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<hr><br><div><p><a href="/post/one">First related post</a> <a href="/cat/news">News</a></p><p><a href="/post/two">Second related post</a> <a href="/cat/meta">Meta</a></p></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('div:not(#main)')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('trailing related posts block');
	});

	test('trailing related-posts block keeps paragraphs with punctuation outside links', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<aside><p><a href="/post/one">First related post</a> — highly recommended!</p><p><a href="/post/two">Second related post</a> <a href="/cat/meta">Meta</a></p></aside></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('aside')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing related posts block');
	});

	test('trailing related-posts block keeps containers with non-paragraph children or low link density', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div><p><a href="/post/one">First related post</a> with plenty of ordinary prose words that dilute the link density well past the heuristic threshold.</p><p><a href="/post/two">Second related post</a> with plenty of ordinary prose words that dilute the link density too.</p></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('div:not(#main)')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing related posts block');
	});

	test('trailing thin-section block uses stage-local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove trailing thin sections');
		const end = source.indexOf('// Remove boilerplate sentences', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements(child, isSvgElement)');
		expect(body).toContain('hasDescendantElement(el, isHeadingElement)');
		expect(body).toContain('hasDescendantElement(el, isContentElement)');
		expect(body).toContain("child.id === 'footnotes'");
		expect(body).toContain("child.tagName === 'HR'");
		expect(body).toContain('totalWords > 300');
		expect(body).toContain("reason: 'trailing thin section'");
	});

	test('trailing thin-section block removes a thin heading CTA tail after long content', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}<section><h3>Subscribe</h3><p>Get our newsletter</p></section></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('section')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'trailing thin section');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test(`trailing thin-section block excludes SVG text from word counts (${process.env.DOM === 'jsdom' ? 'jsdom' : 'linkedom'})`, () => {
		// Cross-DOM regression: JSDOM reports SVG tagName in lowercase ('svg'),
		// while linkedom reports 'SVG'. The stage-local predicate must compare
		// localName so SVG path/text words are excluded under both engines.
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		expect(source).toMatch(/isSvgElement[^\n]*localName\??\.toLowerCase\(\)\s*===\s*'svg'/);
		expect(source).not.toMatch(/isSvgElement[^\n]*tagName\s*===\s*'SVG'/);

		const svgWords = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}<div><h3>Share</h3><svg><text>${svgWords}</text></svg></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('svg')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('trailing thin section');
	});

	test('trailing thin-section block stops at HR boundary and skips footnotes', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}<section><h3>Follow us</h3><p>Bye</p></section><hr><div id="footnotes"><p>note</p></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#footnotes')).not.toBeNull();
		expect(doc.querySelector('section')).toBeNull();
		expect(doc.querySelector('hr')).not.toBeNull();
	});

	test('trailing thin-section block keeps tails with content elements or two prose paragraphs', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}<section><h3>Gallery</h3><img src="/a.png"></section></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('section')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing thin section');

		const doc2 = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}<h3>Wrap</h3><p>real prose words here my friend</p><p>more prose words again dear pal</p></div>`
		);
		const sink2 = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc2.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink2);
		expect(doc2.querySelector('h3')).not.toBeNull();
		expect(sink2.snapshot().map((e) => e.reason)).not.toContain('trailing thin section');
	});

	test('disabled sink stays inert while removals still happen', () => {
		const doc = parseDocument(
			`<div id="main"><time>Mar 4th, 2026</time>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(false);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(sink.snapshot()).toHaveLength(0);
		expect(sink.size()).toBe(0);
		expect(doc.querySelector('time')).toBeNull();
	});
});

describe('RFC-6201 author/contact info sub-block (Story C narrow batch)', () => {
	const subStart = '// Remove author/contact info blocks near the end of content.';
	const subEnd = '// Remove author/share metadata widgets';

	test('fail-closed: author/contact sub-block avoids selector-engine scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf(subStart);
		const end = source.indexOf(subEnd, start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
		expect(body).toContain("reason: 'author contact block'");
	});

	test('removes a labeled author/contact block near the end with diagnostics', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<section id="contact"><div><span>Written by</span><span>Jane Roe</span></div><p>jane@example.com</p></section></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#contact')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'author contact block');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('keeps blocks without a label or without contact info', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="no-label"><p>jane@example.com</p></div><div id="no-contact"><span>Contact</span><span>Jane Roe</span></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#no-label')).not.toBeNull();
		expect(doc.querySelector('#no-contact')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('author contact block');
	});

	test('mailto anchor counts as contact info even without email text', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="contact"><span>Written by</span><a href="mailto:jane@example.com">Jane Roe</a></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#contact')).toBeNull();
	});

	test('root-scoped: pre/code ancestors above the filter root do not shield removal', () => {
		const doc = parseDocument(
			`<code><div id="main"><h1>Title</h1>${longProse}<div id="contact"><span>Written by</span><span>Jane Roe jane@example.com</span></div></div></code>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#contact')).toBeNull();
	});

	test('works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<div id="contact"><span>Written by</span><span>Jane Roe jane@example.com</span></div>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.querySelector('#contact')).toBeNull();
	});
});

describe('RFC-6201 author/share widget sub-block (Story C narrow batch)', () => {
	const subStart = '// Remove author/share metadata widgets';
	const subEnd = '// Remove social engagement counters';

	test('fail-closed: author/share widget sub-block avoids selector-engine scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf(subStart);
		const end = source.indexOf(subEnd, start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
		expect(body).toContain("reason: 'author/share widget'");
	});

	test('removes a share widget with diagnostics and keeps article prose', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="widget"><span>Share</span><span>Follow</span></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#widget')).toBeNull();
		expect(doc.querySelector('#main')!.textContent).toContain('Paragraph 4');
		const events = sink.snapshot().filter((e) => e.reason === 'author/share widget');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('walks up through short wrappers but stops at the 15-word parent threshold', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="outer"><div id="inner"><span>Share</span></div></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		// outer wrapper is short (label only), so the walk-up removes the whole wrapper
		expect(doc.querySelector('#outer')).toBeNull();

		const words = Array.from({ length: 16 }, (_, i) => `word${i}`).join(' ');
		const doc2 = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="bigouter">${words}<div id="biginner"><span>Share</span></div></div></div>`
		);
		const sink2 = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc2.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink2);
		// parent has >15 words, so the walk stops at the inner wrapper
		expect(doc2.querySelector('#bigouter')).not.toBeNull();
		expect(doc2.querySelector('#biginner')).toBeNull();
		expect(doc2.querySelector('#bigouter')!.textContent).toContain('word15');
	});

	test('keeps widgets containing real content elements, but img/picture avatars do not shield', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="keep"><span>Share</span><blockquote>real quote</blockquote></div><div id="avatar"><span>Author</span><img src="/a.png"></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#keep')).not.toBeNull();
		expect(doc.querySelector('#avatar')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing thin section');
	});

	test('root-scoped: content element ancestors above the filter root do not shield removal', () => {
		const doc = parseDocument(
			`<pre><div id="main"><h1>Title</h1>${longProse}<div id="widget"><span>Share</span></div></div></pre>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#widget')).toBeNull();
	});

	test('works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<div id="widget"><span>Share</span></div>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.querySelector('#widget')).toBeNull();
	});
});

describe('RFC-6201 social engagement counters sub-block (Story C narrow batch)', () => {
	test('counter sub-block uses local traversal, not selector scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf('// Remove social engagement counters');
		const end = source.indexOf('// Remove trailing tag/category link blocks', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('walkUpToWrapper');
		expect(body).toContain("reason: 'social engagement counter'");
	});

	test('removes a trailing counter block with diagnostics', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="counters"><span>3 Comments</span></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#counters')).toBeNull();
		const events = sink.snapshot().filter((e) => e.reason === 'social engagement counter');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('bare anchor counter anywhere is removed; anchor with href is kept', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<p><a id="bare">12 Likes</a> <a id="linked" href="/comments">4 Comments</a></p></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#bare')).toBeNull();
		expect(doc.querySelector('#linked')).not.toBeNull();
	});

	test('mid-body non-anchor counters beyond the 200-char near-end gate are kept', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1><div id="mid"><span>9 Likes</span></div>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#mid')).not.toBeNull();
		expect(doc.querySelector('#mid')!.textContent).toContain('9 Likes');
	});

	test('works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<span>3 Comments</span>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.textContent).not.toContain('3 Comments');
	});
});

describe('RFC-6201 trailing tag/category link block sub-block (Story C narrow batch)', () => {
	const subStart = '// Remove trailing tag/category link blocks';

	test('fail-closed: tag/category link sub-block avoids selector-engine scans', () => {
		const source = readFileSync(join(srcRoot, 'stages/filter/content-patterns.ts'), 'utf8');
		const start = source.indexOf(subStart);
		expect(start).toBeGreaterThan(-1);
		const body = source.slice(start);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).not.toContain('.matches(');
		expect(body).toContain('collectDescendantElements');
		expect(body).toContain('hasDescendantElement');
		expect(body).toContain("reason: 'trailing tag link block'");
	});

	test('removes a trailing tag link block with diagnostics', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="tags"><a href="/tag/features">Features</a> <a href="/tag/amazon">Amazon</a> <a href="/tag/kindle">Amazon Kindle</a></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#tags')).toBeNull();
		expect(doc.querySelector('#main')!.textContent).toContain('Paragraph 4');
		const events = sink.snapshot().filter((e) => e.reason === 'trailing tag link block');
		expect(events).toHaveLength(1);
		expect(events[0]!.step).toBe('removeByContentPattern');
	});

	test('keeps link blocks containing a content element', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="keep"><a href="/tag/a">Tag A</a><blockquote>real quote</blockquote></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#keep')).not.toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).not.toContain('trailing tag link block');
	});

	test('keeps mid-body link blocks beyond the 300-char near-end gate', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1><div id="mid"><a href="/tag/a">Tag A</a> <a href="/tag/b">Tag B</a></div>${longProse}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#mid')).not.toBeNull();
	});

	test('keeps link blocks with sentence punctuation', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="punct"><a href="/a">Read this now!</a></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#punct')).not.toBeNull();
	});

	test('keeps link blocks below the 0.8 link-density gate', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}<div id="sparse">filed under some filler words here <a href="/a">Amazon</a></div></div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#sparse')).not.toBeNull();
	});

	test('root-excluded: the filter root div itself is never a removal candidate', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<a href="/tag/a">Tag A</a> <a href="/tag/b">Tag B</a>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.textContent).toContain('Tag A');
		expect(main.textContent).toContain('Tag B');
	});

	test('root-scoped: content elements above the filter root do not shield removal', () => {
		const doc = parseDocument(
			`<blockquote><div id="main"><h1>Title</h1>${longProse}<div id="tags"><a href="/tag/a">Tag A</a> <a href="/tag/b">Tag B</a></div></div></blockquote>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#tags')).toBeNull();
	});

	test('works on a detached root', () => {
		const doc = parseDocument('<html><body></body></html>');
		const main = doc.createElement('div');
		main.innerHTML = `<h1>Title</h1>${longProse}<div id="tags"><a href="/tag/a">Tag A</a> <a href="/tag/b">Tag B</a></div>`;
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(main, 'https://example.com/post', 'Title', '', sink);
		expect(main.querySelector('#tags')).toBeNull();
	});
});

describe('RFC-6201 Story C shared helper migration: local traversal for querySelector residue', () => {
	const sourcePath = join(srcRoot, 'stages/filter/content-patterns.ts');
	const source = readFileSync(sourcePath, 'utf8');

	// Strip block and line comments so prose mentioning selector APIs in
	// comments does not trip the executable-scan contract.
	function stripComments(src: string): string {
		return src
			.replace(/\/\*[\s\S]*?\*\//g, ' ')
			.replace(/(^|[^:])\/\/[^\n]*/g, '$1');
	}

	test('fail-closed static contract: no executable querySelector/querySelectorAll/closest in the module', () => {
		const code = stripComments(source);
		expect(code).not.toMatch(/\.querySelector\(/);
		expect(code).not.toMatch(/\.querySelectorAll\(/);
		expect(code).not.toMatch(/\.closest\(/);
		// Comments must survive stripping (guard against over-aggressive stripping
		// that would silently weaken the contract above).
		expect(source).toMatch(/querySelector/);
		expect(stripComments(source)).not.toContain('querySelector');
	});

	test('isNewsletterElement: descendant content element shields newsletter removal (CONTENT_ELEMENT_SELECTOR mirror)', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}` +
			`<div id="cta">Subscribe to our newsletter today <blockquote><p>quoted article prose stays quoted article prose stays</p></blockquote></div>` +
			`</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#cta')).not.toBeNull();
	});

	test('isNewsletterElement: no descendant content element still removes newsletter section', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${longProse}` +
			`<div id="cta">Subscribe to our newsletter today</div>` +
			`</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#cta')).toBeNull();
	});

	test('hasFollowingProse: nested descendant p after a related block is detected by the mid-article guard', () => {
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${thickProse}` +
			`<div id="spacer">a b</div>` +
			`<div id="inline"><h2>Related stories</h2><a href="/a">Story</a></div>` +
			`<div id="tail"><section><p>Final paragraph of real article prose that keeps going and is clearly long enough to count as following prose for the mid-article heuristic guard in this test fixture here.</p></section></div>` +
			`</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(sink.snapshot().map((e) => e.reason)).toContain('inline related content section');
		expect(doc.querySelector('#tail')).not.toBeNull();
	});

	test('precedingProseWords: nested p inside a div wrapper counts toward the 100-word document-order gate', () => {
		const wrappedProse = `<div id="prose">${longProse}</div>`;
		const grid = `<div id="wrap"><div id="grid">` +
			`<div><img src="/a.jpg"><a href="/1">a</a></div>` +
			`<div><img src="/b.jpg"><a href="/2">b</a></div>` +
			`</div></div>`;
		const doc = parseDocument(
			`<div id="main"><h1>Title</h1>${wrappedProse}${grid}</div>`
		);
		const sink = createRemovalDiagnosticsSink(true);
		removeByContentPattern(doc.querySelector('#main')!, 'https://example.com/post', 'Title', '', sink);
		expect(doc.querySelector('#grid')).toBeNull();
		expect(sink.snapshot().map((e) => e.reason)).toContain('related post cards');
	});
});
