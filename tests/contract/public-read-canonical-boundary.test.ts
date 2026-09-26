/**
 * RFC-6201 Story D — public `read` canonical-boundary contract.
 *
 * The public `read` entry (`src/public/read.ts`) must consume extraction
 * through the canonical application boundary
 * (`createApplicationExtraction` / `extractCanonicalAsync`) and must not
 * import the legacy `Defuddle` facade or the legacy `DefuddleResponse`
 * type. This test locks the static source boundary and re-covers the key
 * runtime behaviors (success, structured READ_FAILED failure, opt-in
 * diagnostics) that must survive the migration unchanged.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { readDocument } from '../../src/public/read';
import { parseLinkedomHTML } from '../../src/utils/linkedom-compat';

const READ_SOURCE_PATH = join(__dirname, '../../src/public/read.ts');
const CONTRACTS_SOURCE_PATH = join(__dirname, '../../src/public/contracts.ts');

const FORBIDDEN_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
	{
		pattern: /from\s+'\.\.\/defuddle'|import\s+'\.\.\/defuddle'/,
		reason: 'the legacy Defuddle facade (src/defuddle.ts)',
	},
	{
		pattern: /\bDefuddleResponse\b/,
		reason: 'the legacy DefuddleResponse type (src/types)',
	},
	{
		pattern: /\bnew\s+Defuddle\b/,
		reason: 'direct construction of the legacy Defuddle facade',
	},
];

const REQUIRED_PATTERN = /from\s+'\.\.\/application\/extract'/;

describe('RFC-6201 Story D public read canonical boundary', () => {
	test('src/public/read.ts does not import the Defuddle facade or DefuddleResponse', () => {
		const source = readFileSync(READ_SOURCE_PATH, 'utf8');
		const violations = FORBIDDEN_PATTERNS.filter(({ pattern }) =>
			pattern.test(source),
		).map(({ reason }) => reason);
		expect(violations).toEqual([]);
	});

	test('src/public/read.ts consumes the canonical application extraction boundary', () => {
		const source = readFileSync(READ_SOURCE_PATH, 'utf8');
		expect(REQUIRED_PATTERN.test(source)).toBe(true);
		expect(source).toContain('createApplicationExtraction');
		expect(source).toContain('extractCanonicalAsync');
	});

	test('the boundary patterns actually reject a forbidden import (self-check)', () => {
		const poisoned = [
			"import { Defuddle } from '../defuddle';",
			"import type { DefuddleResponse } from '../types';",
		];
		for (const sample of poisoned) {
			expect(
				FORBIDDEN_PATTERNS.some(({ pattern }) => pattern.test(sample)),
			).toBe(true);
		}
	});

	test('RFC-6201 §2.1: public ReadOptions is a closed set (url, diagnostics, parseHtml)', () => {
		const contractsSource = readFileSync(CONTRACTS_SOURCE_PATH, 'utf8');
		const readSource = readFileSync(READ_SOURCE_PATH, 'utf8');

		// The public contracts and the runtime allow-list must not mention the
		// retired internal-only `useAsync` flag at all.
		expect(contractsSource).not.toMatch(/useAsync/);
		expect(readSource).not.toMatch(/useAsync/);

		// The runtime allow-list is exactly the closed set.
		expect(readSource).toContain("key !== 'url' && key !== 'diagnostics' && key !== 'parseHtml'");
	});

	test('the retired public useAsync option fails closed as an unknown property', async () => {
		const doc = parseLinkedomHTML(
			'<!doctype html><html><head><title>Boundary</title></head><body><article><h1>Title</h1><p>Body prose long enough to survive filtering.</p></article></body></html>',
		);
		const result = await readDocument(doc, { useAsync: false } as never);
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_INPUT_INVALID');
		expect(result.issues.some((issue) => issue.code === 'options-unexpected-property')).toBe(true);
	});

	test('successful canonical extraction still yields a frozen validated Profile', async () => {
		const doc = parseLinkedomHTML(
			'<!doctype html><html><head><title>Boundary</title></head><body><article><h1>Title</h1><p>Body prose long enough to survive filtering.</p></article></body></html>',
		);
		const result = await readDocument(doc);
		expect(result.status).toBe('success');
		if (result.status !== 'success') return;
		expect(Object.isFrozen(result.profile)).toBe(true);
		expect(result.profile.metadata.claims.some((c) => c.key === 'title')).toBe(true);
		expect(result.diagnostics).toEqual([]);
	});

	test('parse port failures stay structured READ_FAILED results', async () => {
		const result = await readDocument('<article>Body</article>', {
			parseHtml: () => {
				throw new Error('secret parser detail');
			},
		});
		expect(result.status).toBe('failure');
		if (result.status !== 'failure') return;
		expect(result.error.code).toBe('READ_FAILED');
		expect(result.error.message).not.toContain('secret');
	});

	test('opt-in diagnostics project canonical diagnostics; default stays empty', async () => {
		const doc = parseLinkedomHTML(
			`<!doctype html><html><body>
				<main><h1>Article title</h1><p>${'Useful article prose, '.repeat(30)}</p></main>
				<div class="sidebar">Repeated clutter target</div>
			</body></html>`,
		);
		const cloned = () =>
			parseLinkedomHTML(
				`<!doctype html><html><body>
					<main><h1>Article title</h1><p>${'Useful article prose, '.repeat(30)}</p></main>
					<div class="sidebar">Repeated clutter target</div>
				</body></html>`,
			);

		const plain = await readDocument(doc);
		expect(plain.status).toBe('success');
		if (plain.status !== 'success') return;
		expect(plain.diagnostics).toEqual([]);

		const withDiagnostics = await readDocument(cloned(), { diagnostics: true });
		expect(withDiagnostics.status).toBe('success');
		if (withDiagnostics.status !== 'success') return;
		expect(withDiagnostics.diagnostics.length).toBeGreaterThan(0);
		expect(
			withDiagnostics.diagnostics.some((d) => d.code === 'PIPELINE_REMOVAL_RECORDED'),
		).toBe(true);
		for (const diagnostic of withDiagnostics.diagnostics) {
			expect(typeof diagnostic.code).toBe('string');
			expect(typeof diagnostic.path).toBe('string');
			expect(typeof diagnostic.message).toBe('string');
			expect(Object.isFrozen(diagnostic)).toBe(true);
		}
		expect(Object.isFrozen(withDiagnostics.diagnostics)).toBe(true);
	});
});
