import { describe, expect, test } from 'vitest';
import { renderProfileMarkdown } from '../../src/exporters/legacy-markdown/profile/renderer';
import { LegacyProfileMarkdownExporter as ProfileExporter } from '../../src/exporters/legacy-markdown/profile/exporter';
import {
	collapseWhitespace,
	escapeLegacyText,
	joinBlocks,
	normalizeInline,
	renderCodeSpan
} from '../../src/exporters/legacy-markdown/profile/text-policy';
import { validateExporterProfile } from '../../src/profile/validation/exporter';

function validatedProfile(content: Record<string, unknown>) {
	const result = validateExporterProfile({
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims: [] },
		content,
		resources: [],
		diagnostics: [],
		provenance: []
	});
	if (result.status !== 'success') {
		throw new Error(`test profile must validate: ${JSON.stringify(result.issues)}`);
	}
	return result.profile;
}

const text = (id: number, value: string): Record<string, unknown> => ({
	kind: 'text',
	id: `n${id}`,
	value
});

describe('RFC-5102 Story A text policy', () => {
	test('states whitespace, escaping, code span, and block separator rules', () => {
		expect(collapseWhitespace('  one\t two\nthree  ')).toBe(' one two three ');
		expect(escapeLegacyText('a * b [c] <tag> a < b')).toBe('a \\* b \\[c\\] \\<tag> a < b');
		expect(renderCodeSpan('a`b')).toBe('``a`b``');
		expect(joinBlocks(['one', '', 'two'])).toBe('one\n\ntwo');
		expect(normalizeInline(' one \n two ')).toBe('one  \ntwo');
		expect(collapseWhitespace('left\u2009right')).toBe('left\u2009right');
	});
});

describe('RFC-5102 Story A Profile visitor', () => {
	test('renders text, heading, inline basics, hard breaks, and block separators', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [
				{ kind: 'paragraph', id: 'n2', children: [text(3, '  Hello   world  ')] },
				{
					kind: 'heading',
					id: 'n4',
					level: 2,
					children: [
						{ kind: 'emphasis', id: 'n5', children: [text(6, 'bold')] },
						text(7, ' '),
						{ kind: 'strong', id: 'n8', children: [text(9, 'strong')] },
						text(10, ' '),
						{ kind: 'delete', id: 'n11', children: [text(12, 'gone')] },
						text(13, ' '),
						{ kind: 'codeInline', id: 'n14', value: 'a`b' },
						{ kind: 'break', id: 'n15' },
						text(16, 'next')
					]
				},
				{ kind: 'thematicBreak', id: 'n17' }
			]
		});

		const result = new ProfileExporter().export(profile, 'markdown');

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe('Hello world\n\n## *bold* **strong** ~~gone~~ ``a`b``  \nnext\n\n---');
		expect(result.diagnostics).toEqual([]);
		expect(result.capabilities.entries).toEqual([
			{ kind: 'break', level: 'exact', count: 1 },
			{ kind: 'codeInline', level: 'exact', count: 1 },
			{ kind: 'delete', level: 'exact', count: 1 },
			{ kind: 'document', level: 'exact', count: 1 },
			{ kind: 'emphasis', level: 'exact', count: 1 },
			{ kind: 'heading', level: 'exact', count: 1 },
			{ kind: 'paragraph', level: 'exact', count: 1 },
			{ kind: 'strong', level: 'exact', count: 1 },
			{ kind: 'text', level: 'exact', count: 8 },
			{ kind: 'thematicBreak', level: 'exact', count: 1 }
		]);
	});

	test('renders unknown block and inline content without dropping text, with lossy diagnostics', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [
				{
					kind: 'unknownBlock',
					id: 'n2',
					reason: 'unsupported-element',
					children: [
						{ kind: 'paragraph', id: 'n3', children: [text(4, 'block fallback')] }
					]
				},
				{
					kind: 'paragraph',
					id: 'n5',
					children: [
						{
							kind: 'unknownInline',
							id: 'n6',
							reason: 'unsupported-inline',
							children: [text(7, 'inline fallback')]
						}
					]
				}
			]
		});

		const rendered = renderProfileMarkdown(profile);
		expect(rendered.output).toBe('block fallback\n\ninline fallback');
		expect(rendered.diagnostics).toEqual([
			{ code: 'legacy-md/unknown-block-fallback', path: '/content/children/0' },
			{ code: 'legacy-md/unknown-inline-fallback', path: '/content/children/1/children/0' }
		]);
		expect(rendered.degradations).toEqual([
			{ kind: 'unknownBlock', strategy: 'plain-text', count: 1 },
			{ kind: 'unknownInline', strategy: 'plain-text', count: 1 }
		]);
	});

	test('fails closed when the caller rejects declared degradation', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [{ kind: 'unknownBlock', id: 'n2', reason: 'future', children: [text(3, 'kept')] }]
		});

		const result = new ProfileExporter().export(profile, 'markdown', {
			common: { failurePolicy: 'fail' }
		});

		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect('output' in result).toBe(false);
		expect(result.diagnostics).toEqual([
			{ code: 'legacy-md/unknown-block-fallback', path: '/content/children/0' }
		]);
	});

	test('does not mutate the validated Profile while rendering', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [{ kind: 'paragraph', id: 'n2', children: [text(3, 'read only')] }]
		});
		const before = JSON.stringify(profile);

		renderProfileMarkdown(profile);

		expect(JSON.stringify(profile)).toBe(before);
	});
});
