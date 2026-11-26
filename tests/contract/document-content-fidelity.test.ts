import { describe, expect, test } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import type { ExportFormat } from '../../src/api/contracts';
import { serializeDocumentProfile } from '../../src/profile/document';
import { parseDocument } from '../helpers';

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
	test('missing internal targets preserve readable text without emitting a broken link', async () => {
		const { profile } = await readContent('<p>Follow <a href="#missing">the missing section</a> carefully.</p><p data-h2w-target="missing">An unrelated paragraph.</p>');
		for (const format of ['commonmark', 'gfm', 'obsidian', 'html', 'plain'] as const) {
			const result = output(profile, format);
			expect(result.output).toContain('the missing section');
			expect(result.output).not.toContain('#missing');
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
		expect(result.output).toContain('| --- | --- |');
	});
});
