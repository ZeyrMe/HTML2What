import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { extractSchemaOrgData } from '../../src/stages/find/schema-org-data';
import { parseDocument } from '../helpers';

const modulePath = join(__dirname, '../../src/stages/find/schema-org-data.ts');

const identityDecode = (text: string) => text;

describe('RFC-6201 Story C - schema.org data local traversal contract', () => {
	test('fail-closed: extraction does not use a whole-tree selector query', () => {
		const source = readFileSync(modulePath, 'utf8');
		const executableSource = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
		expect(source).toContain('function collectSchemaOrgScripts');
		expect(source).toContain('childNodes');
		expect(executableSource).not.toMatch(/\.\s*querySelectorAll\s*\(/);
	});

	test('collects ld+json scripts across head and body in document order', () => {
		const doc = parseDocument(
			'<!doctype html><html><head>' +
				'<script type="application/ld+json">{ "text": "head" }</script>' +
				'</head><body><div><script type="application/ld+json">{ "text": "body" }</script></div>' +
				'<script type="application/ld+json">{ "text": "tail" }</script></body></html>',
			'https://example.com/local-walk',
		);
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual([{ text: 'head' }, { text: 'body' }, { text: 'tail' }]);
	});

	test('keeps exact attribute matching parity with the selector engine', () => {
		const doc = parseDocument(
			'<!doctype html><html><head>' +
				'<script type="application/ld+json; charset=utf-8">{ "text": "no" }</script>' +
				'<script type="application/ld+json">{ "text": "first" }</script>' +
				'<script>{ "text": "no" }</script>' +
				'<script type="application/ld+json">{ "text": "last" }</script>' +
				'</head><body></body></html>',
			'https://example.com/local-walk',
		);
		const engineScripts = [...doc.querySelectorAll('script[type="application/ld+json"]')];
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual(
			engineScripts.map(script => ({ text: script.textContent?.match(/"(\w+)"\s*\}$/)?.[1] })),
		);
	});

	test('keeps script order and parse-error skip semantics over the local walk', () => {
		const doc = parseDocument(
			'<!doctype html><html><head>' +
				'<script type="application/ld+json">{ "text": "first" }</script>' +
				'<script type="application/ld+json">{ broken </script>' +
				'<script type="application/ld+json">{ "text": "last" }</script>' +
				'</head><body></body></html>',
			'https://example.com/local-walk',
		);
		const data = extractSchemaOrgData({ doc, decodeHtmlEntities: identityDecode });
		expect(data).toEqual([{ text: 'first' }, { text: 'last' }]);
	});
});
