import { describe, expect, test } from 'vitest';
import {
	computeFenceLength,
	DEFAULT_BLOCK_SEPARATOR_POLICY,
	DEFAULT_FENCE_POLICY,
	escapeHtmlTagOpenBrackets,
	escapeMarkdownText,
	normalizeAttributeNewlines,
	escapeTableCellPipes,
	formatLinkDestination,
	formatLinkTitle,
	indentListContinuation,
	joinBlocks,
	listItemPrefix,
	trimInline,
	joinInlineParts,
	renderCodeSpan,
	renderFencedCodeBlock
} from '../../src/exporters/commonmark/primitives';

describe('RFC-5202 Story A Markdown primitives', () => {
	test('preserves leading indentation and trailing blank lines inside code fences', () => {
		expect(renderFencedCodeBlock('    first\nsecond\n\n', '')).toBe('```\n    first\nsecond\n\n```');
	});
	test('grows fences past fence-like code lines and preserves language', () => {
		const code = 'const marker = "```";\n```\n';
		expect(computeFenceLength(code)).toBe(4);
		expect(renderFencedCodeBlock(code, 'ts')).toBe(
			'````ts\nconst marker = "```";\n```\n````'
		);
		expect(DEFAULT_FENCE_POLICY).toEqual({ fenceCharacter: '`', minLength: 3 });
	});

	test('applies injected escaping rules without flavor conditionals', () => {
		const policy = { rules: [[/[*_]/g, '\\$&']] as const };
		expect(escapeMarkdownText('a*b_c', policy)).toBe('a\\*b\\_c');
		expect(escapeHtmlTagOpenBrackets('<script>x</script> <a@b.com> a < b')).toBe(
			'\\<script>x\\</script> <a@b.com> a < b'
		);
		expect(escapeTableCellPipes('a|[b](c|d)')).toBe('a\\|[b](c\\|d)');
	});

	test('renders CommonMark code spans and list continuation indentation', () => {
		expect(renderCodeSpan('a`b')).toBe('``a`b``');
		expect(renderCodeSpan('`edge`')).toBe('`` `edge` ``');
		expect(listItemPrefix({ ordered: false, ordinal: 1, depth: 2 })).toBe('\t\t- ');
		expect(listItemPrefix({ ordered: true, ordinal: 3, depth: 0 })).toBe('3. ');
		expect(indentListContinuation('first\nsecond\n\n')).toBe('first\n\tsecond');
		expect(indentListContinuation('first\n\nsecond')).toBe('first\n\n\tsecond');
	});

	test('keeps link destinations atomic and separates blocks deterministically', () => {
		expect(formatLinkDestination('https://example.com/a(b)')).toBe(
			'https://example.com/a\\(b\\)'
		);
		expect(formatLinkDestination('app:open shared page>')).toBe(
			'<app:open shared page\\>>'
		);
		expect(formatLinkTitle('a\n   b"')).toBe(' "a\nb\\""');
		expect(joinBlocks(['one', '', 'two'])).toBe('one\n\ntwo');
		expect(trimInline('  a  \n  b  ')).toBe('a  \n  b');
		expect(DEFAULT_BLOCK_SEPARATOR_POLICY.blockSeparator).toBe('\n\n');
	});

	test('attribute newlines survive assembly while explicit breaks receive their own spacing', () => {
		const attribute = normalizeAttributeNewlines('line one\n \n line two  \\&copy;"');
		expect(attribute).toBe('line one\nline two  \\&copy;"');
		expect(trimInline(`![${attribute}](image.png)`)).toBe(`![${attribute}](image.png)`);
		expect(joinInlineParts([{ value: 'line one ', hardBreak: false }, { value: '\n', hardBreak: true }, { value: ' line two', hardBreak: false }])).toBe('line one  \nline two');
	});

	test('escapes < as well as > in angle-bracket link destinations (CommonMark)', () => {
		// A Profile-admissible whitespace-carrying href (e.g. a relative
		// reference or custom scheme) must stay one destination token: CommonMark
		// forbids unescaped `<` inside `<...>`, and an unescaped `<` would break
		// the whole link construct.
		expect(formatLinkDestination('app:open shared page<')).toBe(
			'<app:open shared page\\<>'
		);
		expect(formatLinkDestination('my note <v2> final')).toBe(
			'<my note \\<v2\\> final>'
		);
		// No-whitespace destinations are unaffected.
		expect(formatLinkDestination('https://example.com/a<b>')).toBe(
			'https://example.com/a<b>'
		);
	});
});
