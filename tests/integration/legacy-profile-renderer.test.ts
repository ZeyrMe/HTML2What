import { describe, expect, test } from 'vitest';
import { BUILT_IN_EXPORTER_REGISTRY, runRegisteredExporter } from '../../src/exporters/registry';
import { LegacyProfileMarkdownExporter } from '../../src/exporters/legacy-markdown/profile/exporter';
import { renderProfileMarkdown } from '../../src/exporters/legacy-markdown/profile/renderer';
import { validateExporterProfile } from '../../src/profile/validation/exporter';

function validatedProfile(
	content: Record<string, unknown>,
	extra: Record<string, unknown> = {}
) {
	const result = validateExporterProfile({
		schemaVersion: { major: 1, minor: 0 },
		metadata: { claims: [] },
		content,
		resources: [],
		diagnostics: [],
		provenance: [],
		...extra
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

describe('RFC-5102 Story C Profile special semantics', () => {
	test('renders math, callout, and resolved footnotes as exact markdown', () => {
		const profile = validatedProfile(
			{
				kind: 'document',
				id: 'n1',
				children: [
					{
						kind: 'paragraph',
						id: 'n2',
						children: [text(3, 'Value '), { kind: 'mathInline', id: 'n4', value: 'x^2' }, text(5, ' '), { kind: 'footnoteRef', id: 'n6', reference: 'fn1' }]
					},
					{ kind: 'mathBlock', id: 'n7', value: '\\int_0^1 x dx' },
					{ kind: 'callout', id: 'n8', calloutKind: 'warning', children: [{ kind: 'paragraph', id: 'n9', children: [text(10, 'Be careful')] }] }
				]
			},
			{
				footnotes: [{ id: 'fn1', label: '1', content: [text(11, 'First note')] }]
			}
		);

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown');

		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toBe(
			'Value $x^2$ [^1]\n\n$$\n\\int_0^1 x dx\n$$\n\n> [!warning]\n> Be careful\n\n[^1]: First note'
		);
		expect(result.diagnostics).toEqual([]);
		expect(result.capabilities.entries.filter(entry => ['mathInline', 'mathBlock', 'footnoteRef', 'callout'].includes(entry.kind))).toEqual([
			{ kind: 'callout', level: 'exact', count: 1 },
			{ kind: 'footnoteRef', level: 'exact', count: 1 },
			{ kind: 'mathBlock', level: 'exact', count: 1 },
			{ kind: 'mathInline', level: 'exact', count: 1 }
		]);
		expect('degradations' in result).toBe(false);
	});

	test('keeps an unresolved footnote visible and reports a stable diagnostic', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [{ kind: 'paragraph', id: 'n2', children: [{ kind: 'footnoteRef', id: 'n3', reference: 'missing' }] }]
		});

		const rendered = renderProfileMarkdown(profile);

		expect(rendered.output).toBe('[^missing]');
		expect(rendered.diagnostics).toEqual([
			{ code: 'legacy-md/footnote-ref-without-definition', path: '/content/children/0/children/0' }
		]);
		expect(rendered.degradations).toEqual([]);
		expect(rendered.capabilities).toContainEqual({ kind: 'footnoteRef', level: 'exact', count: 1 });
	});

	test('rejects a dangling reference when footnote definitions are supplied', () => {
		const result = validateExporterProfile({
			schemaVersion: { major: 1, minor: 0 },
			metadata: { claims: [] },
			content: {
				kind: 'document',
				id: 'n1',
				children: [{ kind: 'paragraph', id: 'n2', children: [{ kind: 'footnoteRef', id: 'n3', reference: 'fn2' }] }]
			},
			resources: [],
			diagnostics: [],
			provenance: [],
			footnotes: [{ id: 'fn1', content: [text(4, 'First note')] }]
		});

		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.issues).toContainEqual(expect.objectContaining({
			code: 'dangling-footnote-reference',
			path: '/content/children/0/children/0/reference'
		}));
	});

	test('rejects malformed footnote definitions before the renderer can visit them', () => {
		for (const footnotes of [
			[{ id: 'not-an-engine-id', content: [text(3, 'note')] }],
			[{ id: 'fn1', content: [{ kind: 'text', id: 'n3', value: 42 }] }],
			[{ id: 'fn1', label: 'bad]\n# heading', content: [text(3, 'note')] }],
			[{ id: 'fn1' }]
		]) {
			const result = validateExporterProfile({
				schemaVersion: { major: 1, minor: 0 },
				metadata: { claims: [] },
				content: { kind: 'document', id: 'n1', children: [] },
				resources: [],
				diagnostics: [],
				provenance: [],
				footnotes
			});
			expect(result.status, JSON.stringify(footnotes)).toBe('failure');
		}
	});

	test('preserves fail-closed behavior for existing unknown-node degradation', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [{ kind: 'unknownBlock', id: 'n2', reason: 'future', children: [text(3, 'kept')] }]
		});

		const result = new LegacyProfileMarkdownExporter().export(profile, 'markdown', {
			common: { failurePolicy: 'fail' }
		});

		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.diagnostics).toEqual([
			{ code: 'legacy-md/unknown-block-fallback', path: '/content/children/0' }
		]);
	});

	test('promotes the first body row when a table has no canonical header', () => {
		const profile = validatedProfile({
			kind: 'document',
			id: 'n1',
			children: [{
				kind: 'table',
				id: 'n2',
				header: [],
				rows: [
					[
						[{ kind: 'text', id: 'n3', value: 'Name' }],
						[{ kind: 'text', id: 'n4', value: 'Score' }]
					],
					[
						[{ kind: 'text', id: 'n5', value: 'Alice' }],
						[{ kind: 'text', id: 'n6', value: '95' }]
					]
				]
			}]
		});

		expect(renderProfileMarkdown(profile).output).toBe(
			'| Name | Score |\n| --- | --- |\n| Alice | 95 |'
		);
	});

	test('runs through the built-in registry without changing the validated profile', () => {
		const profile = validatedProfile({ kind: 'document', id: 'n1', children: [{ kind: 'paragraph', id: 'n2', children: [text(3, 'ready')] }] });
		const before = JSON.stringify(profile);

		const result = runRegisteredExporter(BUILT_IN_EXPORTER_REGISTRY, profile, 'markdown');

		expect(result).toMatchObject({ status: 'success', output: 'ready', mediaType: 'text/markdown' });
		expect(JSON.stringify(profile)).toBe(before);
	});
});
