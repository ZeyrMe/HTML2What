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

describe('complete footnote reference resolution', () => {
	test('resolves forward, backward and repeated references inside definitions', () => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			'<p>Claim<sup id="fnref:alpha-2"><a href="#fn:alpha">A</a></sup></p>' +
			'<div id="footnotes"><ol>' +
			'<li id="fn:alpha"><p>Alpha <sup id="fnref:beta">B</sup></p></li>' +
			'<li id="fn:beta"><p>Beta <sup id="fnref:alpha">A</sup></p></li>' +
			'</ol></div>');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.footnotes).toHaveLength(2);
		expect(JSON.stringify(result.profile.footnotes?.[0])).toContain('"reference":"fn2"');
		expect(JSON.stringify(result.profile.footnotes?.[1])).toContain('"reference":"fn1"');
		expect(JSON.stringify(result.profile.content)).toContain('"reference":"fn1"');
	});

	test('preserves hyphenated labels and gives explicit numeric labels priority over positions', () => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			'<p><sup id="fnref:alpha-beta">A</sup> <sup id="fnref:1">B</sup></p>' +
			'<div id="footnotes"><ol><li id="fn:alpha-beta"><p>Named definition</p></li>' +
			'<li id="fn:1"><p>Numeric definition</p></li></ol></div>');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.footnotes).toHaveLength(2);
		const content = JSON.stringify(result.profile.content);
		expect(content).toContain('"reference":"fn1"');
		expect(content).toContain('"reference":"fn2"');
	});

	test('keeps existing definitions and readable unresolved markers', () => {
		const result = buildValidatedContentProfile(parseDocument('<body></body>'),
			'<p>Known<sup id="fnref:1">1</sup> Missing<sup id="fnref:missing"><a href="#fn:missing">missing label</a></sup></p>' +
			'<div id="footnotes"><ol><li id="fn:1"><p>Retained definition</p></li></ol></div>');
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.footnotes).toHaveLength(1);
		expect(JSON.stringify(result.profile.content)).toContain('missing label');
		expect(JSON.stringify(result.profile.content)).not.toContain('"reference":"missing"');
	});
});
