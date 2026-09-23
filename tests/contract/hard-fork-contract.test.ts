/**
 * RFC-6201 Story A — hard-fork public contract tests.
 *
 * Covers the frozen contract surface itself: the success/failure unions of
 * `read` / `exportDocument`, the explicit rejection of legacy inputs
 * (old `DefuddleResponse` shapes, old Profile schemas, the legacy
 * `markdown` flavor), and the closed sets (Profile schema versions, export
 * formats, error codes, source kinds).
 */

import { describe, expect, test } from 'vitest';
import { parseDocument } from '../helpers';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import {
	HARD_FORK_ERROR_CODES,
	HARD_FORK_EXPORT_FORMATS,
	HARD_FORK_PROFILE_SCHEMA_VERSIONS,
	isHardForkErrorCode,
	isHardForkExportFormat,
	isHardForkProfileSchemaVersion,
	looksLikeLegacyInput,
} from '../../src/hard-fork';
import { EXPORT_FORMATS, isExportFormat } from '../../src/exporters/contracts';
import { PROFILE_SCHEMA_VERSION } from '../../src/profile/document';

const html =
	'<!doctype html><html><head><title>Hard Fork</title></head><body><article><h1>Title</h1><p>Body <strong>text</strong>.</p></article></body></html>';
const url = 'https://example.com/hard-fork';

describe('RFC-6201 Story A: hard-fork read contract', () => {
	test('reads HTML into a frozen validated Profile', async () => {
		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(result.profile.schemaVersion).toEqual({ major: 1, minor: 0 });
		expect(Object.isFrozen(result.profile)).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	test('accepts a Document and takes exclusive ownership of it', async () => {
		const doc = parseDocument(html, url);
		const first = await read(doc);
		expect(first.status).toBe('success');
		const second = await read(doc);
		expect(second.status).toBe('failure');
		if (second.status !== 'failure') return;
		expect(second.error.code).toBe('SOURCE_OWNERSHIP_CONFLICT');
	});

	test('returns structured failures for malformed input and options', async () => {
		const badInput = await read(42 as never);
		expect(badInput.status).toBe('failure');
		if (badInput.status !== 'failure') return;
		expect(badInput.error.code).toBe('READ_INPUT_INVALID');
		expect('profile' in badInput).toBe(false);

		const badOption = await read(html, { url, useAsync: false } as never);
		expect(badOption.status).toBe('failure');
		if (badOption.status !== 'failure') return;
		expect(badOption.error.code).toBe('READ_INPUT_INVALID');
		expect(badOption.issues.some((issue) => issue.code === 'options-unexpected-property')).toBe(true);
	});

	test('rejects legacy DefuddleResponse-shaped inputs explicitly', async () => {
		const legacyResponse = {
			title: 'Old',
			content: '<p>Old content</p>',
			wordCount: 3,
			contentMarkdown: 'Old content',
		};
		const result = await read(legacyResponse as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('LEGACY_INPUT_REJECTED');
		expect(result.error.issues.some((issue) => issue.code === 'legacy-response-rejected')).toBe(true);
	});

	test('rejects legacy option names instead of coercing them', async () => {
		const result = await read(html, { url, contentSelector: 'article' } as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
	});
});

describe('RFC-6201 Story A: hard-fork exportDocument contract', () => {
	test('exports a hard-fork Profile into every closed-set format', async () => {
		const readResult = await read(html, { url });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		for (const format of HARD_FORK_EXPORT_FORMATS) {
			const outcome = exportDocument(readResult.profile, { format });
			expect(['success', 'lossy']).toContain(outcome.status);
			if (outcome.status === 'failure') return;
			expect(typeof outcome.output).toBe('string');
			expect(Object.isFrozen(outcome)).toBe(true);
		}
	});

	test('keeps lossy exports explicit and queryable', async () => {
		const readResult = await read(
			'<article><p>Intro.</p><table><tr><td>A</td><td>B</td></tr></table></article>',
			{ url },
		);
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		const outcome = exportDocument(readResult.profile, {
			format: 'commonmark',
			options: { common: { failurePolicy: 'lossy' } },
		});
		expect(['success', 'lossy']).toContain(outcome.status);
		if (outcome.status === 'lossy') {
			expect(outcome.degradations.length).toBeGreaterThan(0);
			expect('error' in outcome).toBe(false);
		}
	});

	test('rejects the legacy markdown flavor format', async () => {
		const readResult = await read(html, { url });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;
		const outcome = exportDocument(readResult.profile, { format: 'markdown' as never });
		expect(outcome.status).toBe('failure');
		if (outcome.status !== 'failure') return;
		expect(outcome.error.code).toBe('UNSUPPORTED_FORMAT');
		expect('output' in outcome).toBe(false);
	});

	test('rejects legacy profiles and profiles with old or missing schema versions', async () => {
		const legacyResponse = { title: 't', content: '<p>c</p>', wordCount: 1 };
		const legacyOutcome = exportDocument(legacyResponse as never, { format: 'commonmark' });
		expect(legacyOutcome.status).toBe('failure');
		if (legacyOutcome.status !== 'failure') return;
		expect(legacyOutcome.error.code).toBe('LEGACY_INPUT_REJECTED');

		const oldSchema = { schemaVersion: { major: 0, minor: 9 }, metadata: { claims: [] }, content: { blocks: [] } };
		const oldOutcome = exportDocument(oldSchema as never, { format: 'gfm' });
		expect(oldOutcome.status).toBe('failure');
		if (oldOutcome.status !== 'failure') return;
		expect(oldOutcome.error.code).toBe('LEGACY_INPUT_REJECTED');

		const missingVersion = { metadata: { claims: [] }, content: { blocks: [] } };
		const missingOutcome = exportDocument(missingVersion as never, { format: 'html' });
		expect(missingOutcome.status).toBe('failure');
		if (missingOutcome.status !== 'failure') return;
		expect(missingOutcome.error.code).toBe('PROFILE_INVALID');
	});

	test('returns structured failures for unknown formats and malformed requests', async () => {
		const readResult = await read(html, { url });
		expect(readResult.status).toBe('success');
		if (readResult.status !== 'success') return;

		const unknown = exportDocument(readResult.profile, { format: 'rtf' as never });
		expect(unknown.status).toBe('failure');
		if (unknown.status !== 'failure') return;
		expect(unknown.error.code).toBe('UNSUPPORTED_FORMAT');

		const extra = exportDocument(readResult.profile, {
			format: 'plain',
			flavor: 'legacy-markdown',
		} as never);
		expect(extra.status).toBe('failure');
		if (extra.status !== 'failure') return;
		expect(extra.error.code).toBe('OPTIONS_INVALID');
	});
});

describe('RFC-6201 Story A: closed sets', () => {
	test('Profile schema version set is frozen to exactly the current schema', () => {
		expect(HARD_FORK_PROFILE_SCHEMA_VERSIONS).toEqual([PROFILE_SCHEMA_VERSION]);
		expect(Object.isFrozen(HARD_FORK_PROFILE_SCHEMA_VERSIONS)).toBe(true);
		expect(isHardForkProfileSchemaVersion({ major: 1, minor: 0 })).toBe(true);
		expect(isHardForkProfileSchemaVersion({ major: 0, minor: 9 })).toBe(false);
		expect(isHardForkProfileSchemaVersion(undefined)).toBe(false);
	});

	test('export format set is closed and excludes the legacy markdown flavor', () => {
		expect([...HARD_FORK_EXPORT_FORMATS]).toEqual([
			'commonmark',
			'gfm',
			'obsidian',
			'html',
			'plain',
		]);
		expect(HARD_FORK_EXPORT_FORMATS).not.toContain('markdown');
		// RFC-6101 Story C: the legacy `markdown` flavor family is deleted from
		// the exporter format set too.
		expect(EXPORT_FORMATS).not.toContain('markdown');
		expect(isExportFormat('markdown')).toBe(false);
		expect(isHardForkExportFormat('markdown')).toBe(false);
		expect(isHardForkExportFormat('commonmark')).toBe(true);
	});

	test('error code set is closed and frozen', () => {
		expect(Object.isFrozen(HARD_FORK_ERROR_CODES)).toBe(true);
		for (const code of ['READ_INPUT_INVALID', 'LEGACY_INPUT_REJECTED', 'EXPORT_FAILED']) {
			expect(isHardForkErrorCode(code)).toBe(true);
		}
		expect(isHardForkErrorCode('SOMETHING_ELSE')).toBe(false);
	});

	test('legacy input detection covers response and old-profile shapes only', () => {
		expect(looksLikeLegacyInput({ wordCount: 3 })).toBe(true);
		expect(looksLikeLegacyInput({ contentHtml: '<p>x</p>' })).toBe(true);
		expect(looksLikeLegacyInput({ schemaVersion: { major: 0, minor: 1 } })).toBe(false);
		expect(looksLikeLegacyInput({ schema: 'old' })).toBe(true);
		expect(looksLikeLegacyInput('markdown')).toBe(false);
		expect(looksLikeLegacyInput(null)).toBe(false);
	});
});
