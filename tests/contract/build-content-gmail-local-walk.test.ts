import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const sourcePath = 'src/stages/normalize/build-content.ts';

describe('RFC-6201 Story C — build-content Gmail comment local walk', () => {
	test('fail-closed: normalizeGmailCommentContent has no root-wide selector scan', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function normalizeGmailCommentContent');
		const end = source.indexOf('/**', start + 10);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).toContain('childNodes');
	});

	test('behavior: Gmail direct div comment lines become separate canonical blocks', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<div class="gmail"><div class="comment-content"><div>first line</div><div>second line</div></div></div>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('first line');
		expect(text).toContain('second line');
		expect((text.match(/"kind":"paragraph"/g) ?? []).length).toBeGreaterThanOrEqual(2);
	});

	test('behavior: unrelated comment content outside Gmail remains unchanged', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<div class="comment-content"><div>single block</div></div>'
		);
		expect(result.status).toBe('success');
		expect(JSON.stringify(result)).toContain('single block');
	});
});
