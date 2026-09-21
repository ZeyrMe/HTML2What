import { describe, expect, test } from 'vitest';
import { LegacyProfileMarkdownExporter } from '../../src/exporters/legacy-markdown/profile/exporter';
import { validateExporterProfile } from '../../src/profile/validation/exporter';

function validatedProfile(
	content: Record<string, unknown>,
	claims: readonly Record<string, unknown>[] = []
) {
	const result = validateExporterProfile({
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims },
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

describe('RFC-5102 Story B Profile structure renderer', () => {
	test('renders nested lists and blockquotes without Story B degradation', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [
				{
					kind: 'blockquote',
					id: 'n2',
					children: [{ kind: 'paragraph', id: 'n3', children: [text(4, 'quoted')] }]
				},
				{
					kind: 'list',
					id: 'n5',
					ordered: false,
					items: [
						{
							kind: 'listItem',
							id: 'n6',
							children: [
								{ kind: 'paragraph', id: 'n7', children: [text(8, 'one')] },
								{
									kind: 'list',
									id: 'n9',
									ordered: true,
									items: [
										{
											kind: 'listItem',
											id: 'n10',
											children: [{ kind: 'paragraph', id: 'n11', children: [text(12, 'nested')] }]
										}
									]
								}
							]
						}
					]
				}
			]
		});

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown');

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe('> quoted\n\n- one\n\t\t1. nested');
		expect(result.diagnostics).toEqual([]);
		expect(result.capabilities.entries.find(entry => entry.kind === 'list')?.level).toBe('exact');
		expect(result.capabilities.entries.find(entry => entry.kind === 'blockquote')?.level).toBe('exact');
	});

	test('renders ragged tables with pipe escaping, links, images, and fenced code', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [
				{
					kind: 'paragraph',
					id: 'n2',
					children: [
						{
							kind: 'link',
							id: 'n3',
							href: 'https://example.test/a_(b)',
							title: 'read this',
							children: [text(4, 'go')]
						},
						text(5, ' '),
						{ kind: 'image', id: 'n6', src: 'https://example.test/image.png', alt: 'A', title: 'title' }
					]
				},
				{
					kind: 'table',
					id: 'n7',
					header: [[text(8, 'A|B')], [text(9, 'C')]],
					rows: [
						[[text(10, '1')]],
						[[text(11, '2')], [text(12, '3|x')]]
					]
				},
				{ kind: 'codeBlock', id: 'n13', language: 'ts', value: 'const x = 1;' }
			]
		});

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown');

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe(
			'[go](https://example.test/a_\\(b\\) "read this") ![A](https://example.test/image.png "title")\n\n' +
				'| A\\|B | C |\n| --- | --- |\n| 1 |  |\n| 2 | 3\\|x |\n\n' +
				'```ts\nconst x = 1;\n```'
		);
		expect(result.diagnostics).toEqual([]);
	});

	test('renders figure content and caption as Profile-only structure', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [
				{
					kind: 'figure',
					id: 'n2',
					children: [{ kind: 'paragraph', id: 'n3', children: [text(4, 'figure body')] }],
					caption: [text(5, 'caption')]
				}
			]
		});

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown');

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe('figure body\n\ncaption');
		expect(result.diagnostics).toEqual([]);
	});

	test('builds deterministic YAML frontmatter from metadata claims only', () => {
		const profile = validatedProfile(
			{ kind: 'document', id: 'n1', children: [{ kind: 'paragraph', id: 'n2', children: [text(3, 'body')] }] },
			[
				{ key: 'title', value: 'Lower', source: 'a', confidence: 0.2 },
				{ key: 'title', value: 'Preferred', source: 'b', confidence: 0.9 },
				{ key: 'author', value: 'A "quoted"\nAuthor', source: 'a', confidence: 0.8 },
				{ key: 'description', value: null, source: 'a', confidence: 1 }
			]
		);

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown', {
			common: { includeFrontmatter: true }
		});

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe(
			'---\n' +
			'title: "Preferred"\n' +
			'author: "A \\\"quoted\\\" Author"\n' +
			'---\n\n' +
			'body'
		);
		expect(result.diagnostics).toEqual([]);
	});
});
