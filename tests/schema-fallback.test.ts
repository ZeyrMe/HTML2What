import { describe, test, expect } from 'vitest';
import { parseDocument } from './helpers';
import { exportDocument, read } from '../src/hard-fork';

async function canonicalHtml(html: string): Promise<string> {
	const url = 'https://schema-fallback.example/article';
	const result = await read(parseDocument(html, url), { url });
	if (result.status !== 'success') throw new Error(`canonical read failed: ${result.error.code}`);
	const exported = exportDocument(result.profile, { format: 'html' });
	if (exported.status === 'failure') throw new Error(`canonical export failed: ${exported.error.code}`);
	return exported.output;
}

/**
 * Tests for the schema.org text fallback path in parse().
 *
 * When schema.org structured data contains more text (via `text` or
 * `articleBody`) than the content scorer extracted, defuddle searches
 * the DOM for the element matching the schema text and returns its HTML.
 */
describe('Schema.org text fallback', () => {
	test('uses schema text when it has more words than extracted content', async () => {
		// Short visible article + longer schema.org text → fallback triggers
		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Test Post</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "This is a much longer post body that contains significantly more words than the short article element. It goes on and on with additional sentences to ensure the word count exceeds the extracted content. Here is even more text to make absolutely sure we cross the threshold. The schema text fallback should kick in when this text is longer than what the scorer found."
			}
			</script>
		</head>
		<body>
			<nav><a href="/">Home</a></nav>
			<div id="feed">
				<div class="post" id="other-post">
					<p>Some other post in the feed that is not what we want.</p>
				</div>
				<div class="post" id="target-post">
					<p>This is a much longer post body that contains significantly more words than the short article element. It goes on and on with additional sentences to ensure the word count exceeds the extracted content. Here is even more text to make absolutely sure we cross the threshold. The schema text fallback should kick in when this text is longer than what the scorer found.</p>
				</div>
			</div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		expect(output).toContain('This is a much longer post body');
		expect(output).toContain('schema text fallback should kick in');
	});

	test('uses articleBody from schema.org data', async () => {
		const articleBody = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Article Page</title>
			<script type="application/ld+json">
			{
				"@type": "Article",
				"articleBody": "${articleBody}"
			}
			</script>
		</head>
		<body>
			<header><h1>My Blog</h1></header>
			<main>
				<article>
					<p>${articleBody}</p>
				</article>
			</main>
			<footer>Copyright 2024</footer>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		expect(output).toContain('Lorem ipsum dolor sit amet');
		expect(output).toContain('fugiat nulla pariatur');
	});

	test('does not use schema fallback when extracted content has more words', async () => {
		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Good Extraction</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "Short schema text."
			}
			</script>
		</head>
		<body>
			<article>
				<h1>Full Article</h1>
				<p>This article has plenty of content that the scorer will extract correctly. It contains multiple paragraphs with enough words to exceed the schema text length. The content scorer should pick this up as the main content without needing the schema fallback.</p>
				<p>Here is another paragraph with even more content to make the word count higher. We want to ensure the extracted content exceeds the schema text word count so the fallback does not trigger.</p>
				<p>And a third paragraph for good measure, with additional words and sentences to pad out the content even further beyond what the schema text contains.</p>
			</article>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		// Should use the normally extracted content, not the short schema text
		expect(output).toContain('Full Article');
		expect(output).toContain('multiple paragraphs');
	});

	test('falls back to schema text string when no DOM element matches', async () => {
		// Schema text that does NOT appear in the DOM at all
		const schemaText = 'This unique schema text does not appear anywhere in the visible DOM body content. It has enough words to trigger the fallback path. We need quite a few words here to exceed the extracted content word count. Adding more sentences to be safe and ensure we trigger the right code path.';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>No Match Page</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "${schemaText}"
			}
			</script>
		</head>
		<body>
			<div>
				<p>Tiny content.</p>
			</div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		// When no DOM match, the raw schema text is used
		expect(output).toContain('unique schema text does not appear');
	});

	test('schema fallback finds the smallest matching element', async () => {
		const postText = 'This is the target post content with enough words to trigger the schema text fallback mechanism. It needs to be long enough that its word count exceeds whatever the scorer extracted from the page. Adding more sentences here to pad the word count sufficiently.';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Feed Page</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "${postText}"
			}
			</script>
		</head>
		<body>
			<div id="wrapper">
				<div id="feed">
					<div class="post">
						<p>First post in the feed with different content entirely.</p>
					</div>
					<div class="post" id="target">
						<p>${postText}</p>
					</div>
					<div class="post">
						<p>Third post with yet more different content.</p>
					</div>
				</div>
			</div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		// Should match the target post, not the larger wrapper
		expect(output).toContain('target post content');
		// Should NOT include other posts
		expect(output).not.toContain('First post in the feed');
		expect(output).not.toContain('Third post with yet more');
	});

	test('schema fallback preserves inline formatting in matched element', async () => {
		const plainText = 'This post has formatted content with bold text and italic text and a link to example site. It needs enough words to trigger the schema fallback path so we keep adding more content here.';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Formatted Post</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "${plainText}"
			}
			</script>
		</head>
		<body>
			<div>
				<p>Nav item</p>
			</div>
			<div class="post">
				<p>This post has <strong>formatted content</strong> with <em>bold text</em> and <em>italic text</em> and a <a href="https://example.com">link to example site</a>. It needs enough words to trigger the schema fallback path so we keep adding more content here.</p>
			</div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		// Should preserve HTML formatting
		expect(output).toContain('<strong>formatted content</strong>');
		expect(output).toContain('href="https://example.com');
	});
});

/**
 * Security tests for the schema.org text fallback path.
 *
 * To trigger the fallback, the schema text word count must exceed the
 * extracted content word count. We achieve this by putting a short
 * <article> (which the scorer favors) alongside a longer <div> that
 * contains the schema text plus dangerous elements.
 */
describe('Schema.org text fallback sanitization', () => {
	// Helper: build HTML where the schema fallback triggers and the
	// matched DOM element contains the given dangerous HTML.
	function buildSchemaFallbackHtml(dangerousHtml: string): string {
		const schemaText = 'This is the full post body with enough words to exceed the short article summary that the content scorer will extract. Adding more sentences here to make sure the word count difference is large enough to reliably trigger the schema text fallback path in the parse method.';

		return `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Test</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "${schemaText}"
			}
			</script>
		</head>
		<body>
			<article>
				<h1>Title</h1>
				<p>Short article summary.</p>
			</article>
			<div class="full-post">
				<p>${schemaText}</p>
				${dangerousHtml}
			</div>
		</body>
		</html>`;
	}

	test('strips script tags from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<script>alert("xss")</script>');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('<script');
		expect(output).not.toContain('alert');
	});

	test('strips event handlers from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<img src="x.jpg" onerror="alert(\'xss\')" onclick="steal()">');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('onerror');
		expect(output).not.toContain('onclick');
		expect(output).not.toContain('alert');
		expect(output).not.toContain('steal');
	});

	test('strips style elements from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<style>.x { background: url("https://evil.com/steal") }</style>');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('<style');
		expect(output).not.toContain('evil.com');
	});

	test('strips noscript elements from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<noscript><img src="https://evil.com/track"></noscript>');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('<noscript');
		expect(output).not.toContain('evil.com');
	});

	test('maps safe iframe media and drops unsupported embeds', async () => {
		const html = buildSchemaFallbackHtml(
			'<iframe src="https://www.youtube.com/embed/abc123" width="560" height="315"></iframe>' +
			'<iframe src="https://open.spotify.com/embed/track/xyz"></iframe>'
		);
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).toContain('youtube.com/watch?v=abc123');
		expect(output).not.toContain('open.spotify.com/embed/track/xyz');
		expect(output).not.toContain('<iframe');
	});

	test('strips srcdoc attribute from iframes in schema fallback content', async () => {
		const html = buildSchemaFallbackHtml(
			'<iframe srcdoc="<script>alert(\'xss\')</script>"></iframe>'
		);
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('srcdoc');
		expect(output).not.toContain('alert');
	});

	test('strips object and embed elements from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<object data="https://evil.com/flash.swf"></object><embed src="https://evil.com/plugin">');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('<object');
		expect(output).not.toContain('<embed');
		expect(output).not.toContain('evil.com');
	});

	test('strips javascript: URIs from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<a href="javascript:alert(\'xss\')">click me</a><a href="  javascript:void(0)">spaced</a>');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('javascript:');
	});

	test('strips data:text/html URIs from schema fallback content', async () => {
		const html = buildSchemaFallbackHtml('<img src="data:text/html,<script>alert(1)</script>">');
		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('data:text/html');
	});

	test('strips base tag to prevent URL hijacking', async () => {
		// base tag goes before the article, not inside the dangerous html helper
		const schemaText = 'This is the full post body with enough words to exceed the short article summary that the content scorer will extract. Adding more sentences here to make sure the word count difference is large enough to reliably trigger the schema text fallback path in the parse method.';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Test</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "${schemaText}"
			}
			</script>
		</head>
		<body>
			<base href="https://evil.com/">
			<article>
				<h1>Title</h1>
				<p>Short article summary.</p>
			</article>
			<div class="full-post">
				<p>${schemaText}</p>
			</div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		expect(output).toContain('full post body');
		expect(output).not.toContain('<base');
	});

	test('schema text string fallback does not contain HTML injection', async () => {
		// Schema text that does NOT appear in the DOM → raw text fallback
		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Test</title>
			<script type="application/ld+json">
			{
				"@type": "SocialMediaPosting",
				"text": "Safe text with enough words to trigger fallback. <script>alert('xss')<\\/script> More text here to pad the word count above the threshold of what the scorer extracts from the tiny body."
			}
			</script>
		</head>
		<body>
			<div><p>Tiny.</p></div>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		expect(output).toContain('Safe text');
		expect(output).not.toMatch(/<script/i);
	});

	test('sanitizes markup in the raw schema text fallback', async () => {
		const articleBody =
			'<img src=x onerror="alert(document.cookie)">' +
			'<a href="javascript:alert(1)">click</a>' +
			'<svg><animate onbegin="alert(1)" attributeName="x" dur="1s"></animate></svg>' +
			'<p><strong>Real</strong> content follows with enough words to pad the count well past the threshold.</p>';

		const html = `
		<!DOCTYPE html>
		<html>
		<head>
			<title>Innocent</title>
			<script type="application/ld+json">${JSON.stringify({
				'@context': 'https://schema.org',
				'@type': 'Article',
				headline: 'Innocent',
				articleBody
			})}</script>
		</head>
		<body>
			<main><p>hi</p></main>
		</body>
		</html>`;

		const output = await canonicalHtml(html);

		expect(output).not.toMatch(/onerror/i);
		expect(output).not.toMatch(/onbegin/i);
		expect(output).not.toMatch(/javascript:/i);
		expect(output).toContain('<strong>Real</strong>');
	});
});
