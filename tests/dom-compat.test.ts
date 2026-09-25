import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAboveContentStart } from '../src/stages/filter/content-boundary';
import { parseDocument } from './helpers';
import { read } from '../src/node';
import { exportDocument } from '../src/hard-fork/export';

describe('DOM compatibility', () => {
	test('uses the document URL for metadata without URL meta tags', async () => {
		const url = 'https://www.example.com/posts/article';
		const doc = parseDocument('<html><head><title>An article</title></head><body><article><p>Article text.</p></article></body></html>', url);
		const result = await read(doc);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.metadata.claims).toEqual(expect.arrayContaining([
			expect.objectContaining({ key: 'site', value: 'example.com' }),
		]));
	});

	test('uses an explicit page URL for metadata', async () => {
		const doc = parseDocument('<html><head><title>An article</title></head><body><article><p>Article text.</p></article></body></html>', 'https://old.example/');
		const result = await read(doc, { url: 'https://new.example/posts/article' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.metadata.claims).toEqual(expect.arrayContaining([
			expect.objectContaining({ key: 'site', value: 'new.example' }),
		]));
	});

	test('rejects a Document without an owned URL source', async () => {
		const doc = parseDocument('<html><head><title>An article</title><link rel="canonical" href="https://example.com/post"></head><body><article><p>Article text.</p></article></body></html>');
		const result = await read(doc);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues.some(issue => issue.code === 'source-wrong-type')).toBe(true);
	});

	test.each([
		'<div><span id="before">Before</span></div><section><p id="body">Body.</p></section><div><span id="after">After</span></div>',
		'<div><div><span id="before">Before</span></div></div><p id="body">Body.</p><div><div><span id="after">After</span></div></div>',
	])('compares document order across separate containers: %s', html => {
		const doc = parseDocument(`<html><body><article>${html}</article></body></html>`);
		const before = doc.getElementById('before')!;
		const body = doc.getElementById('body')!;
		const after = doc.getElementById('after')!;
		expect(isAboveContentStart(before, body)).toBe(true);
		expect(isAboveContentStart(after, body)).toBe(false);
		expect(isAboveContentStart(body, body)).toBe(false);
		expect(isAboveContentStart(before, null)).toBe(false);
		expect(isAboveContentStart(doc.createElement('p'), body)).toBe(false);
		expect(isAboveContentStart(doc.querySelector('article')!, body)).toBe(true);
		expect(isAboveContentStart(body, doc.querySelector('article')!)).toBe(false);
	});

	test('preserves dates inside labeled email header rows', async () => {
		const html = readFileSync(join(__dirname, 'fixtures/metadata--email-style-header-block.html'), 'utf8');
		const result = await read(parseDocument(html, 'https://example.com/posts/announcement-reflection/'), { url: 'https://example.com/posts/announcement-reflection/' });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const output = exportDocument(result.profile, { format: 'commonmark' });
		expect(output.status).toBe('success');
		if (output.status !== 'success') return;
		expect(output.output).toContain('Date: Wed, 08 Apr 2026');
	});
});
