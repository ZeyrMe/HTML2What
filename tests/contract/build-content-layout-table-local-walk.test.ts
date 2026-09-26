import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const sourcePath = 'src/stages/normalize/build-content.ts';

function profileText(value: unknown): string {
	return JSON.stringify(value);
}

describe('RFC-6201 Story C — build-content layout-table local walk', () => {
	test('fail-closed: flattenLayoutTables has no root-wide selector or closest scan', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function flattenLayoutTables');
		const end = source.indexOf('/** Preserve inline emphasis', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('behavior: single-column layout table is flattened before Profile canonicalization', () => {
		const document = parseDocument('<div><table><tr><td><p>layout content</p></td></tr></table></div>');
		const result = buildValidatedContentProfile(
			document,
			'<table><tr><td><p>layout content</p></td></tr></table>'
		);
		expect(result.status).toBe('success');
		expect(profileText(result)).toContain('layout content');
		expect(profileText(result)).not.toContain('"table"');
	});

	test('behavior: nested data table remains inside a flattened outer layout cell', () => {
		const document = parseDocument('<div></div>');
		const result = buildValidatedContentProfile(
			document,
			'<table><tr><td><div><table><tr><td>inner a</td><td>inner b</td></tr></table></div></td></tr></table>'
		);
		expect(result.status).toBe('success');
		const text = profileText(result);
		expect(text).toContain('inner a');
		expect(text).toContain('inner b');
	});
});
