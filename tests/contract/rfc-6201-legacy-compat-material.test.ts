/**
 * RFC-6201 Story D batch 5 — static contract: retired compatibility /
 * migration / legacy-new rollback material stays unreachable.
 *
 * Batch 5 removes the old Markdown compatibility gate, the RFC-4401 family
 * migration harness (switch/manifest/dual-run diff), the legacy/new rollback
 * flag, and the old release compatibility report. This contract locks that
 * statically:
 *
 * - the deleted production, release, harness, and generated-report files
 *   stay deleted;
 * - production `src/`, release `scripts/`, the package manifest, and CI
 *   workflows do not reference the retired gate/harness identifiers;
 * - the public entrypoint matrix (`scripts/release/lib/entrypoints.mjs`)
 *   has no compatibility entry mode;
 * - the ordinary release rollback drill (candidate-version rollback in
 *   `scripts/release/release-drill.mjs`) is preserved — it is release
 *   governance, not legacy/new migration rollback material.
 *
 * Scope: batch-5 material only. Batch-4 material (`tests/helpers/legacy-*`
 * and its still-pending consumers) is governed by
 * `no-legacy-test-helpers.test.ts` and is intentionally not scanned here.
 */

import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');

/** Batch-5 files deleted by the hard-fork closeout; each must stay deleted. */
const DELETED_FILES: readonly string[] = [
	// compatibility gate (src + public projection)
	'src/compatibility.ts',
	'src/compatibility/index.ts',
	'src/public/compatibility/index.ts',
	// migration inventory / old runtime+adapter material
	'src/extractors/migration-inventory.ts',
	'src/extractors/legacy-extractor-runtime.ts',
	'src/sources/platform-adapters.ts',
	// family migration harness scripts (switch / manifest / dual-run diff)
	'scripts/check-family-switch.mjs',
	'scripts/check-family-fixture-manifest.mjs',
	'scripts/check-family-migration-diff.mjs',
	'scripts/release/compatibility-report.mjs',
	// test harness
	'tests/harness/family-switch.ts',
	'tests/harness/family-migration-diff.ts',
	'tests/harness/family-fixture-manifest.ts',
	// old release compatibility report
	'docs/generated/release/compatibility-report.json',
];

/** Batch-5 directories that must stay absent. */
const DELETED_DIRS: readonly string[] = [
	'src/compatibility',
	'src/public/compatibility',
	'scripts/compatibility',
	'tests/harness',
];

/**
 * Identifier tokens of the retired gate/harness. Prose comments such as
 * "the compatibility gate (src/compatibility)" in boundary guards do not
 * match; real references to the retired material do.
 */
const RETIRED_TOKENS: readonly string[] = [
	'checkCompatibility',
	'CURRENT_COMPATIBILITY_MANIFEST',
	'compatibility-report',
	'check-family-',
	'family-migration-diff',
	'family-fixture-manifest',
	'migration-inventory',
	'legacy-extractor-runtime',
	'platform-adapters',
];

function referencesRetiredMaterial(source: string): boolean {
	return RETIRED_TOKENS.some((token) => source.includes(token));
}

function listFiles(dir: string, suffixes: readonly string[]): string[] {
	const files: string[] = [];
	if (!existsSync(dir)) return files;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...listFiles(full, suffixes));
		else if (entry.isFile() && suffixes.some((suffix) => entry.name.endsWith(suffix))) files.push(full);
	}
	return files;
}

describe('RFC-6201 Story D batch 5: retired compatibility/migration/rollback material', () => {
	test('deleted batch-5 files and directories stay deleted', () => {
		const violations: string[] = [];
		for (const file of DELETED_FILES) {
			if (existsSync(join(ROOT, file))) violations.push(`file must stay deleted: ${file}`);
		}
		for (const dir of DELETED_DIRS) {
			if (existsSync(join(ROOT, dir))) violations.push(`directory must stay deleted: ${dir}`);
		}
		expect(violations).toEqual([]);
	});

	test('production src/, release scripts/, package manifest, and CI workflows do not reference retired material', () => {
		const violations: string[] = [];
		const targets: string[] = [
			...listFiles(join(ROOT, 'src'), ['.ts']),
			...listFiles(join(ROOT, 'scripts'), ['.mjs', '.ts']),
			...listFiles(join(ROOT, '.github/workflows'), ['.yml']),
			join(ROOT, 'package.json'),
		];
		for (const file of targets) {
			if (referencesRetiredMaterial(readFileSync(file, 'utf8'))) {
				violations.push(`${file} references retired compatibility/migration material`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('the public entrypoint matrix has no compatibility entry mode', () => {
		const source = readFileSync(join(ROOT, 'scripts/release/lib/entrypoints.mjs'), 'utf8');
		expect(/compatibility/i.test(source), 'entrypoints.mjs must not name a compatibility entry mode').toBe(false);
		const checkModes = [...source.matchAll(/check:\s*'([^']+)'/g)].map((match) => match[1]);
		expect(checkModes.length).toBeGreaterThan(0);
		for (const mode of checkModes) {
			expect(mode, `entrypoint check mode "${mode}" must be 'named'`).toBe('named');
		}
	});

	test('the ordinary release rollback drill is preserved and is candidate-version rollback, not migration rollback', () => {
		const drill = readFileSync(join(ROOT, 'scripts/release/release-drill.mjs'), 'utf8');
		expect(drill, 'release drill script must exist').toBeTruthy();
		expect(drill, 'release drill keeps the --rollback-target candidate-version gate').toContain('--rollback-target');
		expect(drill, 'release drill keeps the rollback-target step').toContain('rollback-target');
		expect(/legacy/i.test(drill), 'release drill must not carry a legacy/new migration mode').toBe(false);

		expect(existsSync(join(ROOT, 'tests/integration/release-drill.test.ts'))).toBe(true);
		const drillTest = readFileSync(join(ROOT, 'tests/integration/release-drill.test.ts'), 'utf8');
		expect(drillTest, 'release drill test keeps the rollback-target assertions').toContain('rollback-target');

		const report = JSON.parse(readFileSync(join(ROOT, 'docs/generated/release/drill-report.json'), 'utf8'));
		expect(report.rollback.status).toBe('pass');
		expect(typeof report.rollback.target).toBe('string');
	});

	test('the token scanner actually rejects retired material references (self-check)', () => {
		expect(referencesRetiredMaterial("import { checkCompatibility } from './compatibility';")).toBe(true);
		expect(referencesRetiredMaterial("export { CURRENT_COMPATIBILITY_MANIFEST };")).toBe(true);
		expect(referencesRetiredMaterial("await import('../scripts/release/compatibility-report.mjs');")).toBe(true);
		expect(referencesRetiredMaterial("import { run } from '../harness/family-migration-diff';")).toBe(true);
		// Prose boundary guards and the pending math family switch test name are not retired material.
		expect(referencesRetiredMaterial('the compatibility gate (src/compatibility)')).toBe(false);
		expect(referencesRetiredMaterial("'math-family-switch.test.ts'")).toBe(false);
		expect(referencesRetiredMaterial("const mode = entry.check;")).toBe(false);
	});
});
