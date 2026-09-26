import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const sourcePath = 'src/stages/normalize/build-content.ts';

describe('RFC-6201 Story C — build-content inline-code local walk', () => {
	test('fail-closed: normalizeInlineCodeMarkup has no root-wide selector or closest scan', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function normalizeInlineCodeMarkup');
		const end = source.indexOf('/** Preserve Gmail', start);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('behavior: inline emphasis is serialized into the inline-code value', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<code>a<em>b</em><strong>c</strong><del>d</del></code>'
		);
		expect(result.status).toBe('success');
	expect(JSON.stringify(result)).toContain('a*b***c**~~d~~');
	});

	test('behavior: preformatted code remains protected from inline-markup rewriting', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<pre><code>a<em>b</em></code></pre>'
		);
		expect(result.status).toBe('success');
		expect(JSON.stringify(result)).toContain('a');
		expect(JSON.stringify(result)).toContain('b');
	});

	test('behavior: supplied root itself is excluded while nested code is normalized', () => {
		const document = parseDocument('<code id="root">root <em>markup</em><span><code>nested <em>value</em></code></span></code>');
		const root = document.getElementById('root')!;
		const result = buildValidatedContentProfile(document, root.outerHTML);
		expect(result.status).toBe('success');
		expect(JSON.stringify(result)).toContain('nested *value*');
	});
});
