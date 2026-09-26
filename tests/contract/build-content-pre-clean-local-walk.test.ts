import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const sourcePath = 'src/stages/normalize/build-content.ts';

describe('RFC-6201 Story C — build-content pre-clean local walk', () => {
	test('fail-closed: preClean has no root-wide selector or closest scan', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function preClean');
		const end = source.indexOf('/**', start + 10);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('behavior: pre-clean removes non-content tags without losing content', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<div><script>secret-script</script><style>secret-style</style><wbr><p>visible text</p></div>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('visible text');
		expect(text).not.toContain('secret-script');
		expect(text).not.toContain('secret-style');
	});

	test('behavior: checkbox controls are removed while surrounding text remains', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<p>before<input type="checkbox" checked>after</p>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('before');
		expect(text).toContain('after');
		expect(text).not.toContain('checkbox');
	});

	test('behavior: callout title is lifted before the title subtree is removed', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<div class="callout" data-callout="note"><div class="callout-title"><span class="callout-title-inner">Note</span></div><div class="callout-content"><p>body</p></div></div>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('Note');
		expect(text).toContain('body');
	});
});
