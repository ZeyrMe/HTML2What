/**
 * RFC-6201 Story D batch 4 — static contract: test-only legacy helpers.
 *
 * `tests/helpers/legacy-facade.ts` and `tests/helpers/legacy-defuddle.ts`
 * were historical test boundaries and have now been deleted. Production
 * `src/` must not import them, and active contract tests
 * (`tests/contract/**`) must exercise the canonical `read` /
 * `exportDocument` contract instead of simulating the removed public
 * `Defuddle` entry.
 *
 * The explicit pending list below is retained for any future test-only
 * migration inventory. It must only shrink; adding a file or a new import
 * outside the list fails this contract.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');

/** Contract tests still pending migration to the canonical contract. */
const PENDING_CONTRACT_TESTS: readonly string[] = [];

function listFiles(dir: string, suffix: string): string[] {
	const files: string[] = [];
	if (!existsSync(dir)) return files;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...listFiles(full, suffix));
		else if (entry.isFile() && entry.name.endsWith(suffix)) files.push(full);
	}
	return files;
}

/** Matches real import statements referencing the test-only legacy helpers. */
function referencesLegacyHelper(source: string): boolean {
	return /(?:import|export)[^;'"()]*?from\s+['"][^'"]*helpers\/legacy-(?:facade|defuddle)['"]/.test(source)
		|| /import\s+['"][^'"]*helpers\/legacy-(?:facade|defuddle)['"]/.test(source)
		|| /require\s*\(\s*['"][^'"]*helpers\/legacy-(?:facade|defuddle)['"]\s*\)/.test(source);
}

describe('RFC-6201 Story D batch 4: test-only legacy helper isolation', () => {
	test('deleted helper paths stay deleted', () => {
		expect(existsSync(join(ROOT, 'tests/helpers/legacy-facade.ts'))).toBe(false);
		expect(existsSync(join(ROOT, 'tests/helpers/legacy-defuddle.ts'))).toBe(false);
	});

	test('production src/ never imports the test-only legacy helpers', () => {
		const violations: string[] = [];
		for (const file of listFiles(join(ROOT, 'src'), '.ts')) {
			if (referencesLegacyHelper(readFileSync(file, 'utf8'))) {
				violations.push(`${file} references a tests/helpers/legacy-* helper`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('active contract tests do not import the test-only legacy helpers', () => {
		const violations: string[] = [];
		for (const file of listFiles(join(ROOT, 'tests/contract'), '.test.ts')) {
			// This static check itself quotes forbidden imports in its self-check.
			if (file.endsWith('no-legacy-test-helpers.test.ts')) continue;
			const name = file.split('/').pop() ?? file;
			if (PENDING_CONTRACT_TESTS.includes(name)) continue;
			if (referencesLegacyHelper(readFileSync(file, 'utf8'))) {
				violations.push(`${file} references a tests/helpers/legacy-* helper`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('the import pattern actually rejects a forbidden import (self-check)', () => {
		expect(referencesLegacyHelper("import { Defuddle } from '../helpers/legacy-facade';")).toBe(true);
		expect(referencesLegacyHelper("import { Defuddle } from '../helpers/legacy-defuddle';")).toBe(true);
		expect(referencesLegacyHelper("import * as e from '../helpers/legacy-facade';")).toBe(true);
		// Historical mentions in comments must not trigger the check.
		expect(referencesLegacyHelper("// preserved verbatim in tests/helpers/legacy-facade.ts")).toBe(false);
	});

	test('the pending migration list only names files that still exist and still reference the helpers', () => {
		for (const name of PENDING_CONTRACT_TESTS) {
			const path = join(ROOT, 'tests/contract', name);
			expect(existsSync(path), `${name} must exist while listed as pending`).toBe(true);
			expect(
				referencesLegacyHelper(readFileSync(path, 'utf8')),
				`${name} is listed as pending but no longer references the helpers — shrink the list`,
			).toBe(true);
		}
	});
});
