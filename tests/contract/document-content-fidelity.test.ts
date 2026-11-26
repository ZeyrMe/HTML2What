import { describe, expect, test } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import type { ExportFormat } from '../../src/api/contracts';
import { serializeDocumentProfile } from '../../src/profile/document';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

export async function readContent(fragment: string) {
	const url = 'https://example.com/content-fidelity';
	const document = parseDocument(`<html><body><article id="content"><p>Document context for the content structures below.</p>${fragment}</article></body></html>`, url);
	const result = await read(document, {
		url,
		diagnostics: true,
		rules: [{ id: 'content.fidelity', match: { requiredSelectors: ['#content'] }, content: ['#content'] }],
	});
	if (result.status !== 'success') throw new Error(result.error.message);
	return result;
}

export function output(profile: unknown, format: ExportFormat) {
	const result = exportDocument(profile, { format });
	if (result.status === 'failure') throw new Error(result.error.message);
	return result;
}

describe('document content fidelity', () => {
	test.each(['strong', 'em', 'del'])('style wrapper %s around block content retains every paragraph in table cells', tag => {
		const built = buildValidatedContentProfile(parseDocument('<body></body>'), `<table><tr><td><${tag}><div>First wrapped paragraph.</div><p>Second wrapped paragraph.</p></${tag}><p>Following cell paragraph.</p></td><td>Other column.</td></tr></table>`);
		expect(built.status).toBe('success');
		if (built.status !== 'success') return;
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(built.profile, format);
			if (format === 'plain') expect(result.diagnostics.some(diagnostic => diagnostic.code === 'plain-text/unknown-block-fallback')).toBe(true);
			else expect(result.status).toBe('lossy');
			for (const text of ['First wrapped paragraph.', 'Second wrapped paragraph.', 'Following cell paragraph.', 'Other column.']) expect(result.output).toContain(text);
			if (format === 'html') expect(parseDocument(result.output).querySelectorAll('td p').length).toBeGreaterThanOrEqual(3);
		}
	});
	test('minimal document envelope preserves known source and needs no empty registries', async () => {
		const { profile } = await readContent('<p>A complete ordinary body.</p>');
		expect(profile.sourceUrl).toBe('https://example.com/content-fidelity');
		const { resources, diagnostics, provenance, ...minimal } = profile;
		void resources; void diagnostics; void provenance;
		const persisted = JSON.parse(serializeDocumentProfile(minimal));
		expect(persisted.sourceUrl).toBe(profile.sourceUrl);
		expect(persisted).not.toHaveProperty('resources');
		expect(persisted).not.toHaveProperty('diagnostics');
		expect(persisted).not.toHaveProperty('provenance');
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) expect(output(persisted, format).output).toContain('A complete ordinary body.');
		for (const sourceUrl of ['javascript:alert(1)', '/relative', '', 'https://example.com/\nunsafe']) expect(exportDocument({ ...minimal, sourceUrl }, { format: 'html' }).status).toBe('failure');
		expect(exportDocument({ ...minimal, diagnostics: ['not document content'] }, { format: 'html' }).status).toBe('failure');
	});
	test('complex tables retain caption, sections, spans and block contents across formats', async () => {
		const { profile } = await readContent('<table><caption>Measured results</caption><thead><tr><th colspan="2">Shared heading</th></tr><tr><th>Label</th><th>Value</th></tr></thead><tbody><tr><th rowspan="2">Group label</th><td><p>First cell paragraph.</p><p>Second cell paragraph.</p><ul><li>Cell list item</li></ul><pre><code>const cell = 1;</code></pre></td></tr><tr><td>Last value</td></tr></tbody><tfoot><tr><td colspan="2">Table total</td></tr></tfoot></table>');
		const table = profile.content.kind === 'document' ? profile.content.children.find(node => node.kind === 'table') : undefined;
		expect(table?.kind).toBe('table');
		if (table?.kind !== 'table') return;
		expect(table.rows.map(row => row.section)).toEqual(['head', 'head', 'body', 'body', 'foot']);
		expect(table.rows[0]?.cells[0]?.colSpan).toBe(2);
		expect(table.rows[2]?.cells[0]?.rowSpan).toBe(2);
		expect(table.rows[2]?.cells[1]?.children.map(node => node.kind)).toEqual(['paragraph', 'paragraph', 'list', 'codeBlock']);
		const renderedTable = parseDocument(output(profile, 'html').output);
		expect(renderedTable.querySelectorAll('thead')).toHaveLength(1);
		expect(renderedTable.querySelectorAll('tbody > tr')).toHaveLength(2);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			for (const text of ['Measured results', 'Shared heading', 'Group label', 'First cell paragraph.', 'Second cell paragraph.', 'Cell list item', 'const cell = 1;', 'Last value', 'Table total']) expect(result.output).toContain(text);
			if (format !== 'plain') {
				expect(result.output).toContain('colspan="2"');
				expect(result.output).toContain('rowspan="2"');
				expect(result.output).toContain('<caption>');
			}
		}
		for (const span of [0, -1, 1.5, 1001, '2']) {
			const forged = JSON.parse(JSON.stringify(profile));
			const node = forged.content.children.find((entry: { kind: string }) => entry.kind === 'table');
			node.rows[0].cells[0].colSpan = span;
			expect(exportDocument(forged, { format: 'html' }).status).toBe('failure');
		}
	});
	test('table fallback retains footnote text without a dangling HTML reference', async () => {
		const { profile } = await readContent('<p><a href="#measurements">Read measurements</a></p><table id="measurements"><caption>Measurements</caption><tr><td>Claim<sup id="fnref:1"><a href="#fn:1">1</a></sup></td><td>Evidence</td></tr></table><section id="footnotes"><ol><li id="fn:1"><p>Table footnote explanation.</p></li></ol></section>');
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('Table footnote explanation.');
			const ids = [...result.output.matchAll(/id="(h2w-node-n[0-9]+)"/g)].map(match => match[1]);
			expect(ids.length).toBeGreaterThan(0);
			expect(new Set(ids).size).toBe(ids.length);
			if (format !== 'html') expect(result.output).not.toContain('href="#h2w-fn-');
		}
	});
	test('persisted 1.x tables upgrade at validation without mutating saved data', () => {
		const saved = { schemaVersion: { major: 1, minor: 1 }, metadata: { claims: [] }, resources: [], diagnostics: [], provenance: [], content: { kind: 'document', id: 'n1', children: [{ kind: 'table', id: 'n2', header: [[{ kind: 'text', id: 'n3', value: 'Old header' }]], rows: [[[{ kind: 'text', id: 'n4', value: 'Saved value' }]]] }] } };
		const before = JSON.stringify(saved);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) expect(output(saved, format).output).toContain('Saved value');
		expect(JSON.stringify(saved)).toBe(before);
		expect(exportDocument({ ...saved, schemaVersion: { major: 2, minor: 0 } }, { format: 'html' }).status).toBe('failure');
	});
	test('task states survive reading and all exporters without guessing literal markers', async () => {
		const { profile } = await readContent('<ul><li><input type="checkbox" checked>Completed task</li><li><input type="checkbox">Pending task<ul><li><input type="checkbox" checked>Nested task</li></ul></li><li>[x] Literal marker</li><li>Ordinary item</li></ul><p><input type="checkbox" checked>Unrelated control text</p>');
		const list = profile.content.kind === 'document' ? profile.content.children.find(node => node.kind === 'list') : undefined;
		expect(list?.kind).toBe('list');
		if (list?.kind !== 'list') return;
		expect(list.items.map(item => item.checked)).toEqual([true, false, undefined, undefined]);
		const nested = list.items[1]?.children.find(node => node.kind === 'list');
		expect(nested?.kind === 'list' ? nested.items[0]?.checked : undefined).toBe(true);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('Completed task');
			expect(result.output).toContain('Pending task');
			const readable = format === 'html' ? parseDocument(`<html><body>${result.output}</body></html>`).body.textContent : result.output;
			expect(readable).toContain(format === 'commonmark' ? '\\[x\\] Completed task' : '[x] Completed task');
			expect(readable).toContain(format === 'commonmark' ? '\\[ \\] Pending task' : '[ ] Pending task');
		}
		expect(output(profile, 'gfm').output).toContain('\\[x\\] Literal marker');
	});
	test.each([
		'<p>Follow <a href="#destination">the section</a> carefully.</p><h2 id="destination">Different heading text</h2>',
		'<h2 id="destination">Different heading text</h2><p>Follow <a href="#destination">the section</a> carefully.</p>',
		'<p>Follow <a href="#destination">the section</a> carefully.</p><div id="destination"><p>Target paragraph with enough context.</p></div>',
		'<p>Follow <a href="#destination">the section</a> carefully.</p><ul><li id="destination">Target list item with enough context.</li></ul>',
		'<p>Follow <a href="#destination">the section</a> carefully. <strong id="destination">Target inline content.</strong></p>',
	])('internal links resolve surviving targets: %s', async fragment => {
		const { profile } = await readContent(fragment);
		const html = output(profile, 'html').output;
		const target = /href="#(h2w-node-n[0-9]+)"/.exec(html)?.[1];
		expect(target).toBeDefined();
		expect(html).toContain(`id="${target}"`);
		for (const format of ['commonmark', 'gfm', 'obsidian'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain(`id="${target}"`);
			expect(result.output).toContain(`](#${target})`);
			expect(result.status).toBe('lossy');
		}
		const forged = JSON.parse(JSON.stringify(profile));
		const mutate = (value: unknown): void => {
			if (Array.isArray(value)) { value.forEach(mutate); return; }
			if (typeof value !== 'object' || value === null) return;
			const record = value as Record<string, unknown>;
			if (record.kind === 'link') record.targetId = 'n999999';
			Object.values(record).forEach(mutate);
		};
		mutate(forged);
		expect(exportDocument(forged, { format: 'html' }).status).toBe('failure');
	});
	test.each(['#missing', '#', '#%'])('missing internal target %s preserves readable text without emitting a broken link', async href => {
		const { profile } = await readContent(`<p>Follow <a href="${href}">the missing section</a> carefully.</p><p data-h2w-target="missing">An unrelated paragraph.</p><table><tr><td>Nested <a href="${href}">table action text</a></td><td>Value</td></tr></table>`);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('the missing section');
			expect(result.output).toContain('table action text');
			expect(result.output).not.toContain(`href="${href}"`);
			expect(result.output).not.toContain(`](${href})`);
		}
	});
	test.each(['-', '+'] as const)('callout title and fold %s survive supported outputs', async fold => {
		const { profile } = await readContent(`<div class="callout" data-callout="warning" data-callout-fold="${fold}"><div class="callout-title"><span class="callout-title-inner">Custom title</span></div><div class="callout-content"><p>A warning body with important information to preserve.</p></div></div>`);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('Custom title');
			expect(result.output).toContain('important information');
			if (format === 'commonmark' || format === 'gfm') expect(result.status).toBe('lossy');
		}
		expect(output(profile, 'obsidian').output).toContain(`[!warning]${fold} Custom title`);
		expect(output(profile, 'html').output).toContain(fold === '+' ? '<details open="">' : '<details>');
	});
	test('all exporters retain footnote definitions and HTML binds references to definitions', async () => {
		const { profile } = await readContent('<p>A statement<sup id="fnref:1"><a href="#fn:1">1</a></sup>.</p><section id="footnotes"><ol><li id="fn:1"><p>Footnote definition with <strong>meaningful detail</strong>.</p></li></ol></section>');
		expect(profile.footnotes).toHaveLength(1);
		expect(JSON.parse(serializeDocumentProfile(profile)).footnotes).toEqual(profile.footnotes);
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('Footnote definition');
			expect(result.output).toContain('meaningful detail');
		}
		const html = output(profile, 'html').output;
		expect(html).toContain('href="#h2w-fn-fn1"');
		expect(html).toContain('id="h2w-fn-fn1"');
		const { footnotes: omitted, ...missingDefinitions } = profile;
		void omitted;
		for (const footnotes of [undefined, []]) {
			const result = exportDocument(footnotes === undefined ? missingDefinitions : { ...missingDefinitions, footnotes }, { format: 'html' });
			expect(result.status).toBe('failure');
			if (result.status === 'failure') expect(result.issues.some(issue => issue.code === 'dangling-footnote-reference')).toBe(true);
		}
	});
	test.each([
		'<table><tr><td>Alpha</td><td>Beta</td></tr><tr><td>Gamma</td><td>Delta</td></tr></table>',
		'<table><thead><tr><th>Heading</th></tr></thead><tbody><tr><td>Alpha</td><td>Beta</td></tr><tr><td>Gamma</td><td>Delta</td></tr></tbody></table>',
	])('GFM retains every cell when the header is absent or narrower: %s', async (html) => {
		const { profile } = await readContent(html);
		const result = output(profile, 'gfm');
		for (const value of ['Alpha', 'Beta', 'Gamma', 'Delta']) expect(result.output).toContain(value);
		expect(result.output.includes('| --- | --- |') || result.output.includes('<table>')).toBe(true);
	});
});
