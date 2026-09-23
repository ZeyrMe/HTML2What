/**
 * RFC-6101 Story B — new public entry contract tests.
 *
 * The root/browser/node public entries must expose only the hard-fork
 * `read` / `exportDocument` surface plus the frozen hard-fork constants and
 * types. The legacy `Defuddle` default class, the old `DefuddleResponse`
 * projection, the old option aliases and the compat/full entries are no
 * longer public.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import * as nodeEntry from '../../src/node';
import * as browserEntry from '../../src/browser';
import * as hardForkEntry from '../../src/hardfork';

const root = resolve(__dirname, '../..');
const html =
	'<!doctype html><html><head><title>Entries</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const url = 'https://example.com/entries';

const LEGACY_IDENTIFIERS = [
	'Defuddle',
	'DefuddleClass',
	'DefuddleResponse',
	'DefuddleOptions',
	'DefuddleMetadata',
	'createMarkdownContent',
	'loadRulePackage',
] as const;

describe('RFC-6101 Story B: new public entry surface', () => {
	test('root/node, browser, and hardfork entries expose the hard-fork API', () => {
		for (const entry of [nodeEntry, browserEntry, hardForkEntry]) {
			expect(typeof entry.read).toBe('function');
			expect(typeof entry.exportDocument).toBe('function');
			expect(typeof entry.isHardForkExportFormat).toBe('function');
			expect(typeof entry.isHardForkProfileSchemaVersion).toBe('function');
			expect(typeof entry.isHardForkErrorCode).toBe('function');
			expect(typeof entry.createHardForkError).toBe('function');
			expect(typeof entry.looksLikeLegacyInput).toBe('function');
			expect(Array.isArray(entry.HARD_FORK_EXPORT_FORMATS)).toBe(true);
			expect(Array.isArray(entry.HARD_FORK_PROFILE_SCHEMA_VERSIONS)).toBe(true);
			expect(Array.isArray(entry.HARD_FORK_ERROR_CODES)).toBe(true);
		}
	});

	test('public entries do not export legacy identifiers or a default class', () => {
		for (const entry of [nodeEntry, browserEntry, hardForkEntry]) {
			const defaultExport = (entry as { default?: unknown }).default;
			expect(defaultExport, 'no default export may remain').toBeUndefined();
			for (const identifier of LEGACY_IDENTIFIERS) {
				const value = (entry as Record<string, unknown>)[identifier];
				expect(value, `legacy identifier '${identifier}' must not be exported`).toBeUndefined();
			}
		}
	});

	test('the root/node entry reads HTML through the linkedom adapter', async () => {
		const result = await nodeEntry.read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		const exported = nodeEntry.exportDocument(result.profile, { format: 'gfm' });
		expect(exported.status === 'success' || exported.status === 'lossy').toBe(true);
		if (exported.status === 'failure') return;
		expect(exported.output).toContain('Body');
	});

	test('the browser entry rejects string input without a parseHtml port', async () => {
		const result = await browserEntry.read(html, { url });
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
	});

	test('the browser entry reads string input through an injected parseHtml port', async () => {
		const parseHtml = (source: string, pageUrl?: string) => parseDocument(source, pageUrl);
		const result = await browserEntry.read(html, { url, parseHtml });
		expect(result.status).toBe('success');
	});

	test('the browser entry reads a Document directly and returns the new union', async () => {
		const doc = parseDocument(html, url);
		const result = await browserEntry.read(doc);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(Object.isFrozen(result.profile)).toBe(true);
		// No DefuddleResponse shape may escape a public entry.
		expect('content' in result).toBe(false);
		expect('contentMarkdown' in result).toBe(false);
		expect('wordCount' in result).toBe(false);
	});

	test('old read option aliases are rejected instead of translated', async () => {
		const withLegacyOption = await nodeEntry.read(html, {
			url,
			useAsync: false,
		} as never);
		expect(withLegacyOption.status).toBe('failure');
		if (withLegacyOption.status !== 'failure') return;
		expect(withLegacyOption.error.code).toBe('READ_INPUT_INVALID');

		const withMarkdownOption = await nodeEntry.read(html, {
			url,
			markdown: true,
		} as never);
		expect(withMarkdownOption.status).toBe('failure');
		if (withMarkdownOption.status !== 'failure') return;
		expect(withMarkdownOption.error.code).toBe('READ_INPUT_INVALID');
	});

	test('legacy response inputs are rejected at the entry boundary', async () => {
		const legacyResponse = {
			title: 'Legacy',
			content: '<p>Body</p>',
			wordCount: 2,
			site: 'example.com',
		};
		const result = await nodeEntry.read(legacyResponse as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('LEGACY_INPUT_REJECTED');
	});

	test('the old compat and full entry sources are deleted', () => {
		expect(existsSync(resolve(root, 'src/index.ts')), 'src/index.ts must be gone').toBe(false);
		expect(existsSync(resolve(root, 'src/index.full.ts')), 'src/index.full.ts must be gone').toBe(false);
	});
});
