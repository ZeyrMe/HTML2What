/**
 * RFC-6201 Story D — subscript/superscript evidence contract.
 *
 * Locks the read -> Profile behavior for inline typography nodes
 * (`<sub>`/`<sup>`) across the closed-set exporters, matching the
 * capability matrix declarations in `src/exporters/capabilities/built-in.ts`:
 *
 * - commonmark/gfm: `subscript`/`superscript` degrade `unsupported` via
 *   `html-passthrough` (raw inline `<sub>`/`<sup>`) with explicit diagnostics.
 * - obsidian: native `~…~` / `^…^` markers, status success.
 * - html: exact sanitized `<sub>`/`<sup>` passthrough, status success.
 * - plain: children degrade to their collapsed text at baseline level.
 *
 * Also locks that a footnote marker `<sup>` is classified as `footnoteRef`
 * (never `superscript`) when it cross-references a footnote paragraph.
 */

import { describe, expect, test } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import { validateDocumentProfile } from '../../src/profile/validation/validator';
import type { ProfileInlineNode } from '../../src/profile/nodes';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const URL_ = 'https://example.com/inline-typography-contract';

const HTML = `<!DOCTYPE html>
<html><head><title>Inline Typography</title></head><body><article>
<h1>Inline Typography</h1>
<p>The water molecule is H<sub>2</sub>O, and sulfate is SO<sub>4</sub><sup>2-</sup> in common notation.</p>
<p>Einstein wrote that E = mc<sup>2</sup>, long before this pattern<sup>1</sup> was widely taught.</p>
<p class="footnote"><sup>1</sup>The mass-energy equivalence was published in 1905.</p>
</article></body></html>`;

async function readProfile() {
	const result = await read(parseDocument(HTML, URL_), { url: URL_ });
	expect(result.status).toBe('success');
	if (result.status !== 'success') throw new Error(result.error.message);
	return result.profile;
}

function flattenInlines(node: unknown): ProfileInlineNode[] {
	const record = node as Record<string, unknown>;
	const out: ProfileInlineNode[] = [];
	const kind = record?.kind as string | undefined;
	if (typeof kind === 'string' && kind.length > 0) {
		out.push(node as ProfileInlineNode);
	}
	const childKeys = ['children', 'content', 'blocks', 'inlines'];
	for (const key of childKeys) {
		const value = record?.[key];
		if (!Array.isArray(value)) continue;
		for (const child of value) out.push(...flattenInlines(child));
	}
	return out;
}

describe('RFC-6201 Story D: subscript/superscript evidence contract', () => {
	test('Markdown boundary handling retains the destination of an empty link', () => {
		const built = buildValidatedContentProfile(parseDocument('<html><body></body></html>'), '<a href="/next"></a>');
		if (built.status !== 'success') throw new Error('Expected a link Profile');
		for (const format of ['commonmark', 'gfm', 'obsidian'] as const) {
			const exported = exportDocument(built.profile, { format });
			if (exported.status === 'failure') throw new Error(exported.error.message);
			expect(exported.output).toContain('[](/next)');
		}
	});
	test.each([
		['<p>Foo<span> </span>Bar</p>', 'Foo Bar'],
		['Foo <span>Bar</span>', 'Foo Bar'],
		['<p>Foo<span>Bar</span>Baz</p>', 'FooBarBaz'],
		['<p>Text.<em> Emphasis </em><strong>strong </strong>end</p>', 'Text. Emphasis strong end'],
		['<p>Text <strong><a href="/next">link </a></strong>more</p>', 'Text link more'],
		['<p><i>foo&nbsp;</i>bar</p>', 'foo bar'],
		['<p>foo<i>&nbsp;bar</i></p>', 'foo bar'],
		['<p>H<sub>2</sub>O and foo<code>x</code>bar</p>', 'H2O and fooxbar'],
		['<span> </span><p>Real content.</p><span> </span>', 'Real content.'],
	])('inline boundaries preserve authored separators without adding new ones: %s', async (html, text) => {
		const document = parseDocument(`<html><body><main>${html}</main></body></html>`, URL_);
		const built = buildValidatedContentProfile(document, html);
		const readResult = await read(document, {
			url: URL_,
			rules: [{ id: 'inline', match: { requiredSelectors: ['main'] }, content: ['main'] }]
		});
		for (const result of [built, readResult]) {
			if (result.status !== 'success') throw new Error('Expected successful Profile construction');
			const output = exportDocument(result.profile, { format: 'plain' });
			if (output.status === 'failure') throw new Error(output.error.message);
			expect(output.output.trim().replace(/\u00a0/g, ' ')).toBe(text);
			if (html.includes('href=')) {
				for (const format of ['commonmark', 'gfm', 'obsidian'] as const) {
					const markdown = exportDocument(result.profile, { format });
					if (markdown.status === 'failure') throw new Error(markdown.error.message);
					expect(markdown.output).toMatch(/\*\*\[link\]\([^)]*\/next\)\*\* more/);
				}
			}
		}
	});

	test('read canonicalizes sub/sup elements as subscript/superscript profile nodes', async () => {
		const profile = await readProfile();
		const inlines = flattenInlines(profile.content ?? profile);
		const subscripts = inlines.filter((node) => node.kind === 'subscript');
		const superscripts = inlines.filter((node) => node.kind === 'superscript');
		expect(subscripts.length).toBe(2);
		expect(superscripts.length).toBeGreaterThanOrEqual(2); // `2-` and `2`, excluding the footnote marker
	});

	test('the validator accepts the canonicalized profile', async () => {
		const profile = await readProfile();
		const issues = validateDocumentProfile(profile);
		expect(issues).toEqual([]);
	});

	test('a footnote marker sup is classified as footnoteRef, never superscript', async () => {
		const profile = await readProfile();
		const inlines = flattenInlines(profile.content ?? profile);
		expect(inlines.some((node) => node.kind === 'footnoteRef')).toBe(true);
		// Exactly two non-marker superscripts survive: `2-` and `2`.
		expect(inlines.filter((node) => node.kind === 'superscript')).toHaveLength(2);
	});

	test.each(['commonmark', 'gfm'] as const)(
		'%s reports subscript/superscript as unsupported html-passthrough with diagnostics',
		async (format) => {
			const profile = await readProfile();
			const result = exportDocument(profile, { format });
			expect(result.status).toBe('lossy');
			if (result.status !== 'lossy') return;
			expect(result.mediaType).toBe('text/markdown');
			expect(result.output).toContain('H<sub>2</sub>O');
			expect(result.output).toContain('SO<sub>4</sub><sup>2-</sup>');
			expect(result.output).toContain('mc<sup>2</sup>');
			const degradationKinds = result.degradations.filter(
				(entry) => entry.kind === 'subscript' || entry.kind === 'superscript',
			);
			expect(degradationKinds).toEqual([
				{ kind: 'subscript', strategy: 'html-passthrough', count: 2 },
				{ kind: 'superscript', strategy: 'html-passthrough', count: 2 },
			]);
			expect(result.diagnostics.some((entry) => entry.code === `${format}/subscript-html-fallback`)).toBe(true);
			expect(result.diagnostics.some((entry) => entry.code === `${format}/superscript-html-fallback`)).toBe(true);
		},
	);

	test('obsidian emits native ~…~ / ^…^ markers without loss', async () => {
		const profile = await readProfile();
		const result = exportDocument(profile, { format: 'obsidian' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.output).toContain('H~2~O');
		expect(result.output).toContain('SO~4~^2-^');
		expect(result.output).toContain('mc^2^');
		expect(result.output).toContain('[^1]');
	});

	test('html exports exact sanitized sub/sup elements without loss', async () => {
		const profile = await readProfile();
		const result = exportDocument(profile, { format: 'html' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.mediaType).toBe('text/html');
		expect(result.output).toContain('<sub>2</sub>');
		expect(result.output).toContain('<sub>4</sub>');
		expect(result.output).toContain('<sup>2-</sup>');
		expect(result.output).toContain('<sup>2</sup>');
	});

	test('plain degrades baseline shifts to collapsed text at baseline level', async () => {
		const profile = await readProfile();
		const result = exportDocument(profile, { format: 'plain' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.mediaType).toBe('text/plain');
		expect(result.output).toContain('H2O');
		expect(result.output).toContain('SO42-');
		expect(result.output).toContain('mc2');
	});
});
