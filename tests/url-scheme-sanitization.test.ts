import { describe, test, expect } from 'vitest';
import { canonicalContentHtml } from './helpers';
import { isDangerousUrl } from '../src/utils/dom';

/**
 * URL scheme sanitization on the generic extraction path.
 *
 * `data:` and `blob:` encode a whole document into an attribute, which routes
 * around the script and event-handler stripping done elsewhere in the pipeline,
 * so neither is accepted in a URI attribute. `data:image/*` is the exception —
 * inline images are a normal part of page content — except as an iframe `src`,
 * where an SVG document can execute script.
 *
 * External `https:` iframes are deliberately not blocked: embeds are legitimate
 * content and the caller parsing the page opted into them.
 */

const FILLER = '<p>Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris.</p>';

function buildPage(body: string): string {
	return `<html><head><title>Test</title></head><body><article>${FILLER}${body}${FILLER}</article></body></html>`;
}

async function parse(body: string) {
	return canonicalContentHtml(buildPage(body), 'https://example.com/page');
}

describe('isDangerousUrl', () => {
	test('blocks script-smuggling schemes', () => {
		expect(isDangerousUrl('javascript:alert(1)')).toBe(true);
		expect(isDangerousUrl('data:text/html,<script>alert(1)</script>')).toBe(true);
		expect(isDangerousUrl('blob:https://evil.example/uuid')).toBe(true);
	});

	test('allows inline images and ordinary URLs', () => {
		expect(isDangerousUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(false);
		expect(isDangerousUrl('https://example.com/a')).toBe(false);
		expect(isDangerousUrl('mailto:a@example.com')).toBe(false);
	});

	test('allows relative URLs, which bbcode and comment builders pass', () => {
		expect(isDangerousUrl('/relative/path')).toBe(false);
		expect(isDangerousUrl('#anchor')).toBe(false);
		expect(isDangerousUrl('page.html')).toBe(false);
	});

	test('rejects every data: URI when inline images are not allowed', () => {
		// iframe src: an SVG document in a frame can execute script, unlike <img>.
		expect(isDangerousUrl('data:image/svg+xml,<svg/>', false)).toBe(true);
		expect(isDangerousUrl('data:image/png;base64,iVBORw0KGgo=', false)).toBe(true);
		expect(isDangerousUrl('https://example.com/a', false)).toBe(false);
	});

	test('ignores whitespace and control characters used to evade matching', () => {
		expect(isDangerousUrl('java\tscript:alert(1)')).toBe(true);
		expect(isDangerousUrl('  JavaScript:alert(1)')).toBe(true);
		expect(isDangerousUrl('data:\ntext/html,x')).toBe(true);
	});
});

describe('generic extraction path sanitization', () => {
	test('strips script-smuggling schemes and event handlers from canonical HTML', async () => {
		const content = await parse('<iframe src="data:text/html,<script>alert(1)</script>"></iframe><iframe src="data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'><script>alert(2)</script></svg>"></iframe><iframe src="blob:https://evil.example/uuid"></iframe><a href="javascript:alert(3)">click</a><p onclick="alert(4)">text</p><iframe srcdoc="<script>alert(5)</script>"></iframe>');
		expect(content).not.toContain('data:text/html');
		expect(content).not.toContain('data:image/svg+xml');
		expect(content).not.toContain('blob:');
		expect(content).not.toContain('javascript:');
		expect(content).not.toContain('onclick');
		expect(content).not.toContain('srcdoc');
	});

	test('preserves external iframe embeds and relative links', async () => {
		const content = await parse('<iframe src="https://www.youtube.com/embed/abc"></iframe><a href="/relative/ok">link</a>');
		expect(content).toContain('https://www.youtube.com/watch?v=abc');
		expect(content).toContain('https://example.com/relative/ok');
	});

	test('does not leak iframe-only attributes into canonical HTML', async () => {
		const content = await parse('<iframe src="https://example.com/embed" sandbox="allow-scripts"></iframe>');
		expect(content).not.toContain('sandbox=');
		expect(content).not.toContain('allow-scripts');
	});

	test('strips event handlers on the content root element itself', async () => {
		// The canonical HTML exporter must sanitize the root element as well as
		// its descendants.
		const content = await parse(`<article onclick="alert('root')">${FILLER}${FILLER}</article>`);
		expect(content).not.toContain('onclick');
	});
});
