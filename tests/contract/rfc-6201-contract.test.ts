/**
 * RFC-6201 Story A: the four hard-fork contract boundaries.
 *
 * These tests intentionally exercise the public trust boundaries with
 * untrusted values. They are separate from the older feature-oriented tests
 * so a future internal migration can keep this contract evidence intact.
 */

import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import { createSourceDocument } from '../../src/sources/contracts';
import { createSourceLoadOutcome } from '../../src/sources/selection/contracts';
import { PROFILE_SCHEMA_VERSION } from '../../src/profile/document';
import { HARD_FORK_EXPORT_FORMATS } from '../../src/hard-fork/contracts';

const html = '<!doctype html><html><head><title>Contract</title></head><body><article><h1>Contract</h1><p>Body.</p></article></body></html>';
const url = 'https://example.test/contract';

describe('RFC-6201 Story A: Public API contract', () => {
	test('read exposes only the frozen Profile result union', async () => {
		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;

		expect(result.profile.schemaVersion).toEqual(PROFILE_SCHEMA_VERSION);
		expect(Object.isFrozen(result)).toBe(true);
		expect(Object.isFrozen(result.profile)).toBe(true);
		for (const legacyKey of ['contentHtml', 'contentMarkdown', 'contentSelector', 'title', 'wordCount']) {
			expect(legacyKey in result).toBe(false);
		}
	});

	test('read rejects legacy response-shaped input without throwing', async () => {
		const result = await read({ title: 'legacy', content: '<p>old</p>', wordCount: 1 } as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('LEGACY_INPUT_REJECTED');
		expect('profile' in result).toBe(false);
		expect(Object.isFrozen(result)).toBe(true);
	});
});

describe('RFC-6201 Story A: Profile and exporter contracts', () => {
	test.each([
		['legacy response', { title: 'legacy', content: '<p>old</p>', wordCount: 1 }, 'LEGACY_INPUT_REJECTED'],
		['missing schema', { metadata: { claims: [] }, content: { kind: 'document', children: [] }, resources: [], diagnostics: [], provenance: [] }, 'PROFILE_INVALID'],
		['old schema', { schemaVersion: { major: 0, minor: 9 }, metadata: { claims: [] }, content: { kind: 'document', children: [] }, resources: [], diagnostics: [], provenance: [] }, 'LEGACY_INPUT_REJECTED'],
		['unknown schema', { schemaVersion: { major: 2, minor: 0 }, metadata: { claims: [] }, content: { kind: 'document', children: [] }, resources: [], diagnostics: [], provenance: [] }, 'LEGACY_INPUT_REJECTED'],
		['unknown property', { schemaVersion: PROFILE_SCHEMA_VERSION, metadata: { claims: [] }, content: { kind: 'document', children: [] }, resources: [], diagnostics: [], provenance: [], legacy: true }, 'PROFILE_INVALID'],
	] as const)('fails closed for %s', (_name, profile, code) => {
		let outcome: ReturnType<typeof exportDocument> | undefined;
		expect(() => {
			outcome = exportDocument(profile as never, { format: 'commonmark' });
		}).not.toThrow();
		expect(outcome?.status).toBe('failure');
		if (outcome?.status !== 'failure') return;
		expect(outcome.error.code).toBe(code);
		expect('output' in outcome).toBe(false);
		expect(Object.isFrozen(outcome)).toBe(true);
	});

	test('keeps exporter format and options sets closed', async () => {
		const result = await read(html, { url });
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;

		for (const request of [
			null,
			[],
			{},
			{ format: 'markdown' },
			{ format: 'rtf' },
			{ format: 'plain', unexpected: true },
		] as unknown[]) {
			const outcome = exportDocument(result.profile, request as never);
			expect(outcome.status).toBe('failure');
			expect('output' in outcome).toBe(false);
		}
		for (const format of HARD_FORK_EXPORT_FORMATS) {
			const outcome = exportDocument(result.profile, { format });
			expect(['success', 'lossy']).toContain(outcome.status);
		}
	});
});

describe('RFC-6201 Story A: Source contract', () => {
	test('source rejects Profile/Markdown impostors and undeclared fields', () => {
		const base = {
			document: { URL: url },
			kind: 'dom',
			effectiveUrl: url,
			urlSource: 'explicit',
			completeness: 'unknown',
			missingReasons: [],
			provenance: [],
		};
		expect(createSourceDocument({ ...base, markdown: '# nope' } as never)).toMatchObject({ ok: false, error: { code: 'impostor-content' } });
		expect(createSourceDocument({ ...base, profile: { schemaVersion: PROFILE_SCHEMA_VERSION } } as never)).toMatchObject({ ok: false, error: { code: 'impostor-content' } });
		expect(createSourceDocument({ ...base, document: { URL: url, kind: 'profile' } } as never)).toMatchObject({ ok: false, error: { code: 'impostor-content' } });
	});

	test('source load outcomes preserve explicit failure semantics', () => {
		const failed = createSourceLoadOutcome({ status: 'failed', error: { code: 'network-error', message: 'offline' } });
		const unauthorized = createSourceLoadOutcome({ status: 'unauthorized', reason: 'login required' });
		const incomplete = createSourceLoadOutcome({ status: 'incomplete', reason: 'partial', missingReasons: ['incomplete-data'] });
		for (const result of [failed, unauthorized, incomplete]) {
			expect(result.ok).toBe(true);
			if (result.ok) expect(Object.isFrozen(result.value)).toBe(true);
		}
	});
});
