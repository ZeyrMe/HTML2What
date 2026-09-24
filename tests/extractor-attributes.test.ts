import { beforeAll, describe, test, expect } from 'vitest';
import { canonicalContentHtml, parseDocument } from './helpers';
import { read } from '../src/node';
import { exportDocument } from '../src/hard-fork/export';
import { isExtractorClass, SITE_TOKENS } from '../src/utils/comments';

// Covers the canonical extractor boundary: page-authored styling and legacy
// marker attributes must not leak into the validated Profile or HTML export.

const GMAIL_URL = 'https://mail.google.com/mail/u/0/#inbox/thread-f:1';

// A Gmail body as Outlook writes it: every paragraph is its own div repeating
// the sender's font stack, wrapped in Gmail's own .im / .adM chrome classes.
const GMAIL_HTML = `
<html>
<head><title>Styled thread - jane@example.com - Gmail</title></head>
<body>
<div role="main">
	<h2 class="hP">Styled thread</h2>
	<div class="adn ads">
		<div class="gE">
			<span email="alex@example.com" name="Alex Rivera" class="gD"><span>Alex Rivera</span></span>
			<span class="g3" title="May 13, 2026, 11:02 PM"><span>May 13, 2026, 11:02 PM</span></span>
		</div>
		<div class="ii gt">
			<div class="a3s aiL">
				<div dir="ltr"><div class="adM"></div>
					<div id="m_123divBody" style="font-family:Aptos,Calibri,sans-serif;font-size:12pt;color:rgb(0,0,0)">Interesting</div>
					<div style="font-family:Aptos,Calibri,sans-serif"><br></div>
					<div class="im" style="color:rgb(80,0,80)" data-legacy-id="xyz">This really is a trial and error process</div>
					<div style="font-family:Aptos,Calibri,sans-serif"><br></div>
					<div style="font-family:Aptos,Calibri,sans-serif"><br></div>
					<div style="font-family:Aptos,Calibri,sans-serif">Do you recall the dosage?</div>
				</div>
			</div>
		</div>
	</div>
</div>
</body>
</html>
`;

describe('extractor output attributes', () => {
	let content = '';
	beforeAll(async () => {
		content = await canonicalContentHtml(GMAIL_HTML, GMAIL_URL);
	});

	test('strips page-authored style, class, id, and data attributes', () => {
		expect(content).not.toContain('style=');
		expect(content).not.toContain('Aptos');
		expect(content).not.toContain('class="im"');
		expect(content).not.toContain('adM');
		expect(content).not.toContain('m_123divBody');
		expect(content).not.toContain('data-legacy-id');
	});

	test('keeps the extractor comment markup the reader depends on', () => {
		expect(content).toContain('<blockquote>');
		expect(content).toContain('<strong>Alex Rivera</strong>');
		expect(content).toContain('May 13, 2026, 11:02 PM');
	});

	test('keeps allowed attributes on message content', () => {
		expect(content).toContain('Interesting');
		expect(content).toContain('This really is a trial and error process');
	});

	// Rich-text composers write a paragraph break as its own <div><br></div>, so a
	// message body arrives as alternating content and spacer divs.
	test('drops the empty spacer divs between paragraphs', () => {
		expect(content).not.toMatch(/<div[^>]*>\s*<br\s*\/?>\s*<\/div>/);
		expect(content).not.toContain('<br>');
		// The lines they separated are still there, still in order, and still
		// separate blocks rather than run together into one.
		expect(content).toMatch(
			/<p>Interesting<\/p>\s*<p>This really is a trial and error process<\/p>\s*<p>Do you recall the dosage\?<\/p>/
		);
	});

	test('diagnostics mode leaves canonical extractor output unchanged', async () => {
		const plain = await canonicalContentHtml(GMAIL_HTML, GMAIL_URL);
		const diagnosticRead = await read(parseDocument(GMAIL_HTML, GMAIL_URL), {
			url: GMAIL_URL,
			diagnostics: true,
		});
		expect(diagnosticRead.status).toBe('success');
		if (diagnosticRead.status !== 'success') return;
		const diagnosticExport = exportDocument(diagnosticRead.profile, { format: 'html' });
		expect(diagnosticExport.status).toBe('success');
		if (diagnosticExport.status !== 'success') return;
		expect(diagnosticExport.output).toBe(plain);
	});
});

const REDDIT_URL = 'https://www.reddit.com/r/test/comments/abc123/test_post/';

// buildContentHtml wraps the post in `<site> post` and the thread in
// `<site> comments`, so the site identifier has to survive alongside the marker.
const REDDIT_HTML = `
<html>
<head><title>Test Post : test</title></head>
<body>
<h1>Test Post Title</h1>
<shreddit-post
  author="original_poster"
  subreddit-prefixed-name="r/test"
  post-title="Test Post Title"
  score="42"
  created-timestamp="2025-01-15T10:00:00Z"
  permalink="/r/test/comments/abc123/test_post/">
  <div slot="text-body"><p style="color:#111" class="md">The post body.</p>
  <div class="post entry sponsored">Page markup using the marker word.</div></div>
</shreddit-post>
<shreddit-comment author="commenter" score="7" depth="0" permalink="/r/test/comments/abc123/c1/">
  <div slot="comment"><p class="richtext" style="font-size:14px">A reply.</p></div>
</shreddit-comment>
</body>
</html>
`;

describe('site wrapper classes', () => {
	let content = '';
	beforeAll(async () => {
		const result = await read(parseDocument(REDDIT_HTML, REDDIT_URL), {
			url: REDDIT_URL,
		});
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const output = exportDocument(result.profile, { format: 'html' });
		expect(output.status).toBe('success');
		if (output.status !== 'success') return;
		content = output.output;
	});

	test('keeps the post and comments semantics in canonical HTML', () => {
		expect(content).toContain('The post body.');
		expect(content).toContain('Page markup using the marker word.');
		expect(content).toContain('<h2>Comments</h2>');
		expect(content).toContain('A reply.');
	});

	test('still strips page styling inside the wrappers', () => {
		expect(content).not.toContain('style=');
		expect(content).not.toContain('richtext');
	});

	// `post` and `comments` are ordinary CMS class names, and extractor bodies are
	// lifted verbatim from the page, so matching on the marker word alone would let
	// a page div keep all of its classes. Only the enumerated site tokens qualify.
	test('does not let page markup borrow the wrapper markers', () => {
		expect(content).toContain('Page markup using the marker word.');
		expect(content).not.toContain('sponsored');
		expect(content).not.toContain('entry');
	});
});

// Guards the tokens no fixture happens to exercise. These are emitted by
// hackernews.ts (post-text), buildQuotedPost (quoted-post), and x-article.ts /
// x-oembed.ts (x-article). If the allowlist stops matching them, the classes
// vanish silently and no other test notices.
describe('isExtractorClass', () => {
	test('accepts every class the extractors emit', () => {
		for (const token of [
			'comment', 'comments', 'comment-author', 'comment-content', 'comment-date',
			'comment-link', 'comment-metadata', 'comment-points',
			'post', 'post-content', 'post-text', 'quoted-post', 'x-article',
			...SITE_TOKENS,
		]) {
			expect(isExtractorClass(token), token).toBe(true);
		}
	});

	test('rejects page markup, including the CMS words the markers share', () => {
		for (const token of [
			'entry', 'sponsored', 'md', 'richtext', 'im', 'adM', 'CToWUd',
			'highlight', 'postscript', 'commentary', 'x-articles',
		]) {
			expect(isExtractorClass(token), token).toBe(false);
		}
	});
});
