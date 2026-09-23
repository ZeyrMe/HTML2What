import { describe, expect, test } from 'vitest';
import { createMarkdownContent } from '../../src/markdown';
import { escapeLegacyTagOpeners } from '../../src/exporters/legacy-markdown/render/markdown-format';
import { escapeLegacyText } from '../../src/exporters/legacy-markdown/profile/text-policy';

/**
 * RFC-2302 Story B — the legacy `<` HTML-tag escape (issue #285) must have a
 * single implementation. The rule used to be inlined twice (the Turndown
 * escape override in `src/markdown.ts` and `escapeLegacyText` in the Profile
 * text policy); this test pins the shared helper and cross-checks that both
 * consumers still apply exactly that rule, so a future edit in one renderer
 * cannot silently drift from the other.
 */

const RULE_CASES: readonly [string, string][] = [
	// `<` that opens a tag (name + whitespace, `/` or `>`) is escaped
	['Monte<video>', 'Monte\\<video>'],
	['a</p b', 'a\\</p b'],
	['<h1 ', '\\<h1 '],
	['<h1', '<h1'], // name at end-of-string: nothing follows, not a tag opener
	['x <em>y</em>', 'x \\<em>y\\</em>'],
	// email autolinks: `@` after the name — intact
	['<a@b.com>', '<a@b.com>'],
	// URL autolinks: `:` after the name — intact
	['<https://example.com>', '<https://example.com>'],
	// bare comparison — intact
	['a < b', 'a < b'],
	// not a tag name (digit, hyphen start) — intact
	['<1 < -x', '<1 < -x']
];

describe('RFC-2302 shared legacy tag-escape rule', () => {
	test('escapeLegacyTagOpeners applies the issue-#285 rule exactly', () => {
		for (const [input, expected] of RULE_CASES) {
			expect(escapeLegacyTagOpeners(input), input).toBe(expected);
		}
	});

	test('a pre-escaped opener is not double-escaped by the rule itself', () => {
		// The shared rule never touches an existing backslash; Turndown's base
		// table (which runs first in escapeLegacyText) turns `\` into `\\`,
		// so this case is only meaningful for the raw helper.
		expect(escapeLegacyTagOpeners('\\<video')).toBe('\\<video');
		expect(escapeLegacyText('\\<video')).toBe('\\\\<video');
	});

	test('Profile escapeLegacyText delegates to the same shared rule', () => {
		for (const [input, expected] of RULE_CASES) {
			// escapeLegacyText also runs Turndown's escape table; none of these
			// cases contain table-triggering characters, so only the tag rule
			// (plus `-` list-marker escapes, avoided here) differs.
			expect(escapeLegacyText(input), input).toBe(expected);
		}
	});

	test('legacy DOM renderer still applies the same rule (characterization)', () => {
		const markdown = createMarkdownContent(
			'<article><p>Monte&lt;video&gt; tail</p></article>',
			''
		);
		expect(markdown).toBe('Monte\\<video> tail');
	});

	test('turndown base escapes still run before the tag rule', () => {
		// `*` and `` ` `` are escaped by the base table first, then the tag
		// rule; both renderers must agree on the composed result.
		const input = 'a * b [c] <tag> a < b';
		expect(escapeLegacyText(input)).toBe('a \\* b \\[c\\] \\<tag> a < b');
	});
});
