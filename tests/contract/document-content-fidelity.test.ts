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
