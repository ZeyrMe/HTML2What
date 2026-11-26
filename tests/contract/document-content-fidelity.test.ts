import { describe, expect, test } from 'vitest';
import { read } from '../../src/api/node';
import { exportDocument } from '../../src/api/export';
import type { ExportFormat } from '../../src/api/contracts';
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
