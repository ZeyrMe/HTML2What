import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDocument } from '../helpers';
import { Defuddle } from '../helpers/legacy-defuddle';
import { createMarkdownContent } from '../../src/markdown';
import { isRecord } from '../../src/utils/unknown';
import {
	canonicalizeProfile,
	createNodeIdSequence,
	type NodeIdSequence
} from '../../src/stages/normalize/profile-canonicalizer';
import {
	createStandardDomAdapter,
	standardDomAdapterUnknownHandler,
	type HostNodeLike
} from '../../src/stages/normalize/standard-dom-adapter';
import { renderMarkdownThroughProfile } from '../../src/stages/normalize/markdown-export-bridge';

function collectNodeIds(value: unknown, output: string[] = []): string[] {
	if (!isRecord(value)) return output;
	if (typeof value.id === 'string') output.push(value.id);
	if ('content' in value) collectNodeIds(value.content, output);
	if (Array.isArray(value.children)) {
		for (const child of value.children) collectNodeIds(child, output);
	}
	return output;
}

function canonicalizeFragment(html: string, nodeIdSequence: NodeIdSequence) {
	const doc = parseDocument('<html><body></body></html>');
	const fragment = doc.createElement('div');
	fragment.innerHTML = html;
	return canonicalizeProfile(fragment as HostNodeLike, createStandardDomAdapter(), {
		onUnknownNode: standardDomAdapterUnknownHandler,
		nodeIdSequence
	});
}

async function markdownForFixture(fileName: string, url: string): Promise<string> {
	const html = readFileSync(new URL(`../fixtures/${fileName}`, import.meta.url), 'utf8');
	const doc = parseDocument(html, url);
	const offlineFetch: typeof fetch = async () => {
		throw new Error('network disabled in fixture regression tests');
	};
	const response = await Defuddle(doc, url, { separateMarkdown: true, fetch: offlineFetch });
	if (response.contentMarkdown === undefined) {
		throw new Error(`fixture ${fileName} did not produce markdown`);
	}
	return response.contentMarkdown;
}

describe('RFC-5102 Story C Profile bridge footnotes', () => {
	test('shares one node-id sequence across nested canonicalizer runs', () => {
		const sequence = createNodeIdSequence();
		const first = canonicalizeFragment('<p>definition</p>', sequence);
		const second = canonicalizeFragment('<p>main <em>content</em></p>', sequence);
		const ids = [...collectNodeIds(first.profile), ...collectNodeIds(second.profile)];

		expect(ids.length).toBeGreaterThan(0);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toEqual(expect.arrayContaining(['n1', 'n2']));
	});

	test('renders a real footnote definition through the production Profile bridge', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<p>Body<sup id="fnref:alpha-1">1</sup></p>',
			'<div id="footnotes"><ol><li id="fn:alpha"><p>Definition text.</p></li></ol></div>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe('Body[^alpha]\n\n[^alpha]: Definition text.');
	});

	test('keeps nested list items inside their parent footnote definition', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<p>Body<sup id="fnref:alpha-1">1</sup></p>',
			'<div id="footnotes"><ol><li id="fn:alpha"><p>Definition text.</p><ul><li>Nested detail.</li></ul></li></ol></div>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'Body[^alpha]\n\n[^alpha]: Definition text.\n\n- Nested detail.'
		);
	});

	test('resolves positional references to labelled definitions', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<p>Body<sup id="fnref:1-1">1</sup></p>',
			'<div id="footnotes"><ol><li id="fn:alpha"><p>Definition text.</p></li></ol></div>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe('Body[^alpha]\n\n[^alpha]: Definition text.');
	});

	test('preserves callout title and fold markers through the Profile bridge', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<div class="callout" data-callout="info">',
			'<div class="callout-title"><div class="callout-title-inner">A callout title</div></div>',
			'<div class="callout-content"><p>Body <strong>content</strong>.</p></div>',
			'</div>',
			'<div class="callout" data-callout="faq" data-callout-fold="-">',
			'<div class="callout-title"><div class="callout-title-inner">Is this foldable?</div></div>',
			'<div class="callout-content"><p>Hidden body.</p></div>',
			'</div>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'> [!info] A callout title\n> Body **content**.\n\n> [!faq]- Is this foldable?\n> Hidden body.'
		);
	});

	test('wraps inline-only comment metadata in one paragraph', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<blockquote>',
			'<div class="comment">',
			'<div class="comment-metadata"><span class="comment-author"><strong>Bob @bob@other.social</strong></span> · <a href="https://example.test/comments/1">2026-04-20</a></div>',
			'<div class="comment-content"><p>Comment body.</p></div>',
			'</div>',
			'</blockquote>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'> **Bob @bob@other.social** · [2026-04-20](https://example.test/comments/1)\n> \n> Comment body.'
		);
	});

	test('keeps pure-inline list item containers on one markdown line', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<ol><li><a href="https://example.test/story">Story title</a> <span class="sitebit">(<a href="https://example.test">example.test</a>)</span></li></ol>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'1. [Story title](https://example.test/story) ([example.test](https://example.test))'
		);
	});

	test('keeps an image adjacent to a preceding fenced code block', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<pre><code>node --prof app.js</code></pre><img src="https://example.test/profile.png">';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'```\nnode --prof app.js\n```\n![](https://example.test/profile.png)'
		);
	});

	test('preserves legacy spacing between table-cell elements', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<table><tbody><tr><td><div>left</div><div>right</div></td><td><code>a</code><br> <code>b</code></td></tr></tbody></table>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'| left  right | `a`   `b` |\n| --- | --- |'
		);
	});

	test('keeps a paragraph terminal hard break before an image', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<p>First<br></p><img src="https://example.test/a.png">')).toBe(
			'First  \n\n![](https://example.test/a.png)'
		);
	});

	test('keeps consecutive and terminal hard breaks in one paragraph', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<p>First<br><br>Second<br></p><img src="https://example.test/a.png">')).toBe(
			'First  \n  \nSecond  \n\n![](https://example.test/a.png)'
		);
	});

	test('preserves safe text-only sub markup without restoring attributes', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<p>2021<sub>5ya</sub></p>')).toBe('2021<sub>5ya</sub>');
		expect(renderMarkdownThroughProfile(doc, '<p><sub data-x="evil"><em>5ya</em></sub></p>')).toBe('*5ya*');
	});

	test('treats direct thead cells as one legacy table header row', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<table><thead><th>Base</th><th>Mesa</th></thead><tbody><tr><td>7.8mm</td><td>--</td></tr></tbody></table>')).toBe(
			'| Base | Mesa |\n| --- | --- |\n| 7.8mm | \\-- |'
		);
	});

	test('drops a figure image wrapper link like the legacy renderer', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<figure><a href="https://example.test/source"><img src="https://example.test/image.png" alt="Figure image"></a></figure>')).toBe(
			'![Figure image](https://example.test/image.png)'
		);
	});

	test('preserves inline code in definition terms', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<dl><dt><code>Array()</code></dt><dd>Creates an Array.</dd></dl>')).toBe(
			'`Array()`\n\nCreates an Array.'
		);
	});

	test('preserves safe text-only sup markup without altering footnote references', () => {
		const doc = parseDocument('<html><body></body></html>');

		expect(renderMarkdownThroughProfile(doc, '<p>Rafael<sup class="note">2</sup>, Archit<sup>1</sup></p>')).toBe(
			'Rafael<sup>2</sup>, Archit<sup>1</sup>'
		);
		expect(renderMarkdownThroughProfile(doc, '<p>Body<sup id="fnref:alpha-1">1</sup></p><div id="footnotes"><ol><li id="fn:alpha"><p>Definition.</p></li></ol></div>')).toBe(
			'Body[^alpha]\n\n[^alpha]: Definition.'
		);
	});

	test('preserves the legacy title-to-body whitespace gap for an X Article', async () => {
		const url = 'https://x.com/example/article/123';
		const html = readFileSync(new URL('../fixtures/general--x.com-article.html', import.meta.url), 'utf8');
		const doc = parseDocument(html, url);
		const response = await Defuddle(doc, url);
		const legacy = createMarkdownContent(response.content, url);

		expect(legacy).toContain('Lorem Ipsum Dolor Sit Amet\n\n \n\nLorem ipsum dolor sit amet');
		expect(renderMarkdownThroughProfile(doc, response.content)).toBe(legacy);
	});

	test('keeps Vimeo embeds as a safe iframe through the Profile bridge', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<article><p>A Vimeo video should stay as iframe:</p><iframe src="https://player.vimeo.com/video/45725193?h=a290f71a57" width="100%" height="100%" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen=""></iframe></article>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'A Vimeo video should stay as iframe:\n\n<iframe src="https://player.vimeo.com/video/45725193?h=a290f71a57" width="100%" height="100%" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen=""></iframe>'
		);
	});

	test('does not restore unsafe or non-whitelisted Vimeo iframe attributes', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<iframe src="https://player.vimeo.com/video/45725193" style="display:none" srcdoc="<script>alert(1)</script>" onload="alert(1)" data-secret="nope"></iframe>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'<iframe src="https://player.vimeo.com/video/45725193"></iframe>'
		);
		expect(renderMarkdownThroughProfile(doc, '<iframe src="https://evil.example/video/1"></iframe>')).toBe('');
	});

	test('keeps fenced code blocks inside legacy table cells', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<table><tbody><tr><td><div><pre>typedef /* implementation-defined */ size_t;</pre></div></td><td></td><td><div>(since C++17)</div></td></tr></tbody></table>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'| ``` typedef /* implementation-defined */ size_t; ``` |  | (since C++17) |\n| --- | --- | --- |'
		);
	});

	test('preserves sanitized SVG markup through the Profile bridge', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<p>Diagram:</p><svg class="diagram" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" fill="none" stroke="black"></circle><text x="50" y="55" text-anchor="middle">Node</text></svg>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'Diagram:\n\n<svg class="diagram" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" fill="none" stroke="black"></circle><text x="50" y="55" text-anchor="middle">Node</text></svg>'
		);
	});

	test('flattens a layout table while retaining nested data tables and hard breaks', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = [
			'<table><tbody><tr><td>',
			'<strong>First</strong><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>',
			'<br><strong>Second</strong><table><tbody><tr><td>C</td><td>D</td></tr></tbody></table>',
			'</td></tr></tbody></table>'
		].join('');

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'**First**\n\n| A | B |\n| --- | --- |\n\n  \n**Second**\n\n| C | D |\n| --- | --- |'
		);
	});

	test('keeps Gmail div-delimited comment lines as quoted paragraphs', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<div class="gmail"><blockquote><div class="comment-content"><div>Hi<div>First line</div><div>Second line</div></div></div></blockquote></div>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'> Hi\n> \n> First line\n> \n> Second line'
		);
	});

	test('keeps safe data images without widening Profile URL acceptance', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<img src="data:image/png;base64,AAAA" alt="preview"> <img src="javascript:alert(1)" alt="bad">';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'![preview](data:image/png;base64,AAAA)'
		);
	});

	test('preserves inline emphasis inside code and legacy font containers', () => {
		const doc = parseDocument('<html><body></body></html>');
		const html = '<blockquote><p><code>Use <i>true</i> values</code> <font>in this note</font></p></blockquote>';

		expect(renderMarkdownThroughProfile(doc, html)).toBe(
			'> `Use *true* values` in this note'
		);
	});

	test('preserves malformed LessWrong nested-list depth from the legacy golden', async () => {
		const markdown = await markdownForFixture(
			'general--lesswrong.com-s-N7nDePaNabJdnbXeE-p-vJFdjigzmcXMhNTsx.html',
			'https://lesswrong.com/s/N7nDePaNabJdnbXeE/p/vJFdjigzmcXMhNTsx'
		);

		expect(markdown).toContain(
			'\t\t\t\t\t\t- [Conditioning Generative Models for Alignment](https://lesswrong.com/posts/JqnkeqaPseTgxLgEL/conditioning-generative-models-for-alignment) by Jozdien'
		);
		expect(markdown).toContain('\t\t- **Distribution specification.**');
		expect(markdown).toContain('\t\t- What factors influence generalization behavior?');
	});

	test('does not add a blank line between an Obsidian ordered item and its fence', async () => {
		const markdown = await markdownForFixture(
			'general--obsidian.md-blog-verify-obsidian-sync-encryption.html',
			'https://obsidian.md-blog-verify-obsidian-sync-encryption'
		);

		expect(markdown).toMatch(/3\. Go to the Console and run the following code, by copy\/pasting it and pressing the Return key:\n[ \t]*```javascript/);
		expect(markdown).not.toMatch(/3\. Go to the Console and run the following code, by copy\/pasting it and pressing the Return key:\n[ \t]*\n[ \t]*```javascript/);
	});

	test('keeps layout-table quote attribution blocks separated', async () => {
		const markdown = await markdownForFixture(
			'table-layout--paulgraham.com-makersschedule.html',
			'https://paulgraham.com/makerschedule.html'
		);

		expect(markdown).toContain('– Charles Dickens\n\nJuly 2009');
		expect(markdown).not.toContain('– Charles Dickens July 2009');
	});

	test('keeps Blogger blockquote attribution on one quoted line', async () => {
		const markdown = await markdownForFixture(
			'table-layout--blogger-two-column.html',
			'https://example.com/blogger-two-column'
		);

		expect(markdown).toContain('> [18 comments](https://www.example.com/comments/post/12345) this item posted by the management [5/27/2004 11:57:00 PM](http://blog.example.com/2004/05/one-minute-guide.html)');
		expect(markdown).not.toContain('> [18 comments](https://www.example.com/comments/post/12345)\n>\n> this item posted by the management');
	});
});
