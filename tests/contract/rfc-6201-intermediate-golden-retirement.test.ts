/**
 * RFC-6201 Story D batch 6 — static contract: retired intermediate golden
 * material under `tests/expected/` stays deleted.
 *
 * Batch 6 removes the last inactive leftovers of the retired
 * fixture/intermediate golden gate: the intermediate-stage HTML snapshots
 * and the intermediate profile JSON under `tests/expected/`. These files
 * were reachable only from the deleted `tests/intermediate-golden.test.ts`
 * and its update script; the active baseline is the hard-fork full
 * manifest (`tests/contract/hard-fork-full-manifest.test.ts`, 209 fixtures
 * × 5 exporters), and `tests/integration/release-pipeline.test.ts` already
 * locks `tests/expected/` as an unreachable golden root for the release
 * pipeline.
 *
 * This contract fails closed if the directory is recreated or if any
 * active test/script/config references it.
 */

import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');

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

/** Real references to the retired golden root; prose mentions do not match. */
function referencesRetiredRoot(source: string): boolean {
	if (HARMLESS.test(source)) source = source.replace(HARMLESS, '');
	// Any quoted path traversing into tests/expected, except the deliberately
	// invalid paths the release-pipeline contract quotes to prove rejection.
	return /['"][^'"]*tests\/expected\/(?!example\.md|canonical\/example\.html)[^'"]*['"]/.test(source)
		|| /["']\.\.\/expected\//.test(source);
}

/** Quoted strings that mention the root without traversing into it. */
const HARMLESS = /['"]tests\/expected\/+['"]/;

describe('RFC-6201 Story D batch 6: retired tests/expected intermediate golden material', () => {
	test('the retired golden root and its intermediate files stay deleted', () => {
		expect(existsSync(join(ROOT, 'tests/expected')), 'tests/expected must stay deleted').toBe(false);
		expect(
			existsSync(join(ROOT, 'tests/expected/intermediate')),
			'tests/expected/intermediate must stay deleted'
		).toBe(false);
	});

	test('no active test, script, config, or workflow references the retired golden root', () => {
		const violations: string[] = [];
		const targets: string[] = [
			...listFiles(join(ROOT, 'tests'), ['.ts']),
			...listFiles(join(ROOT, 'scripts'), ['.mjs', '.ts']),
			...listFiles(join(ROOT, '.github/workflows'), ['.yml']),
			join(ROOT, 'package.json'),
			join(ROOT, 'vitest.config.ts'),
		];
		for (const file of targets) {
			// This static check quotes forbidden paths in its self-check.
			if (file.endsWith('rfc-6201-intermediate-golden-retirement.test.ts')) continue;
			if (referencesRetiredRoot(readFileSync(file, 'utf8'))) {
				violations.push(`${file} references the retired tests/expected golden root`);
			}
		}
		expect(violations).toEqual([]);
	});

	test('the reference pattern actually rejects retired-root reads (self-check)', () => {
		expect(referencesRetiredRoot("const files = glob('tests/expected/*.html');")).toBe(true);
		expect(referencesRetiredRoot("readFileSync('tests/expected/intermediate/author-contact-block.html')")).toBe(true);
		expect(referencesRetiredRoot("import fixture from '../expected/footnotes--numeric-anchor-id.html';")).toBe(true);
		// The release-pipeline contract quotes deliberately invalid paths; prose
		// mentions of the retired root do not count as reachability.
		expect(referencesRetiredRoot("'tests/expected/example.md',")).toBe(false);
		expect(referencesRetiredRoot("'tests/expected/canonical/example.html'")).toBe(false);
		expect(referencesRetiredRoot("expect(out).not.toContain('tests/expected/')")).toBe(false);
		expect(referencesRetiredRoot('the legacy tests/expected baseline is not the active gate')).toBe(false);
	});
});
