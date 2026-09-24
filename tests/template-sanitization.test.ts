import { describe, test, expect } from 'vitest';
import { canonicalContentHtml, parseDocument } from './helpers';
import { read } from '../src/node';

// GHSA-3cr7-rgx8-76c3: template fragments evade descendant traversal and can
// become executable through mutation XSS when server output is reparsed.

const PARA = '<p>Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris.</p>';

function makeArticle(payload: string): string {
	return `<!DOCTYPE html>
<html>
<head><title>Template payload</title></head>
<body>
<article>
<h1>Template payload</h1>
${PARA}
<p>before ${payload} after</p>
${PARA}
${PARA}
</article>
</body>
</html>`;
}

const PAYLOADS: Array<[string, string]> = [
	['event handler in an SVG-wrapped template', '<svg><template><img src="x" onerror="alert(document.domain)"></template></svg>'],
	['script in a bare template', '<template><script>alert(1)</script></template>'],
	['javascript: URL in a template', '<template><a href="javascript:alert(1)">click</a></template>'],
	['srcdoc iframe in a template', '<template><iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe></template>'],
	['nested templates', '<template><template><img src="x" onerror="alert(1)"></template></template>'],
];

describe('Template content sanitization (GHSA-3cr7-rgx8-76c3)', () => {
	for (const [name, payload] of PAYLOADS) {
		test(`strips ${name}`, async () => {
			const content = await canonicalContentHtml(makeArticle(payload), 'https://example.com/template');

			expect(content).not.toMatch(/<template\b/i);
			expect(content).not.toMatch(/\son[a-z]+\s*=/i);
			expect(content).not.toMatch(/<script\b/i);
			expect(content).not.toContain('javascript:');
			expect(content).not.toContain('srcdoc');
			expect(content).toContain('before');
			expect(content).toContain('after');
		});
	}
});

describe('Removed selector compatibility boundary', () => {
	test('rejects the legacy contentSelector option instead of selecting an unsafe root', async () => {
		const result = await read(
			parseDocument(makeArticle('<template><script>alert(1)</script></template>'), 'https://example.com/root'),
			{
				url: 'https://example.com/root',
				contentSelector: 'template',
			} as never,
		);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues.some(issue => issue.code === 'options-unexpected-property')).toBe(true);
	});
});
