import { readFileSync } from 'fs';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { buildValidatedContentProfile } from '../../src/stages/normalize/build-content';

const sourcePath = 'src/stages/normalize/build-content.ts';

describe('RFC-6201 Story C — build-content footnote local walk', () => {
	test('fail-closed: liftFootnotes has no selector scan or closest dependency', () => {
		const source = readFileSync(sourcePath, 'utf8');
		const start = source.indexOf('function liftFootnotes');
		const end = source.indexOf('/**', start + 10);
		expect(start).toBeGreaterThan(-1);
		expect(end).toBeGreaterThan(start);
		const body = source.slice(start, end);
		expect(body).not.toMatch(/querySelector(?:All)?\(/);
		expect(body).not.toContain('.closest(');
		expect(body).toContain('childNodes');
	});

	test('behavior: fnref and direct footnote definitions become Profile footnotes', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<p>Claim<sup id="fnref:1">1</sup></p><div id="footnotes"><ol><li id="fn:1"><p>First note <a href="#fnref:1">back</a></p></li></ol></div>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('First note');
		expect(text).toContain('"footnotes"');
		expect(text).not.toContain('href');
	});

	test('behavior: nested list items remain content instead of becoming extra definitions', () => {
		const result = buildValidatedContentProfile(
			parseDocument('<div></div>'),
			'<p>Claim<sup id="fnref:1">1</sup></p><div id="footnotes"><ol><li id="fn:1"><p>First note</p><ul><li>Nested item</li></ul></li></ol></div>'
		);
		expect(result.status).toBe('success');
		const text = JSON.stringify(result);
		expect(text).toContain('First note');
		expect(text).toContain('Nested item');
	});
});
