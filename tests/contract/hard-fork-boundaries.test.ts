/**
 * RFC-6101 Story A — hard-fork module-boundary contract.
 *
 * Locks the static dependency graph of `src/hard-fork/**`: the new entry
 * must not reach the legacy `Defuddle` facade (`src/defuddle.ts`), the
 * compatibility gate (`src/compatibility*`), or the legacy markdown
 * exporter (`src/exporters/legacy-markdown*`, `src/markdown.ts`).
 * Extraction must go through the application use case, and export through
 * the exporter port.
 */

import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const HARD_FORK_DIR = join(__dirname, '../../src/hard-fork');

const FORBIDDEN_IMPORT_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
	{
		pattern: /from\s+'(\.\.\/)+defuddle'|import\s+'\.?\.?\/?(\.\.\/)*defuddle'|\bdefuddle\/(node|full)?'\s*;/,
		reason: 'the legacy Defuddle facade (src/defuddle.ts)',
	},
	{
		pattern: /from\s+'(\.\.\/)+compatibility(\/index)?'|from\s+'(\.\.\/)+src\/compatibility(\/index)?'/,
		reason: 'the compatibility gate (src/compatibility)',
	},
	{
		pattern: /from\s+'(\.\.\/)+markdown'|from\s+'(\.\.\/)+exporters\/legacy-markdown(\/|';)/,
		reason: 'the legacy markdown exporter (src/markdown.ts, src/exporters/legacy-markdown)',
	},
	{
		pattern: /from\s+'(\.\.\/)+stages\/normalize\/markdown-export-bridge'/,
		reason: 'the legacy markdown export bridge (src/stages/normalize/markdown-export-bridge.ts); the hard-fork read path must use the generic builder (stages/normalize/build-content.ts)',
	},
];

function listHardForkSources(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...listHardForkSources(full));
		else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(full);
	}
	return files;
}

describe('RFC-6101 Story A hard-fork module boundaries', () => {
	test('src/hard-fork/** contains TypeScript sources to inspect', () => {
		expect(listHardForkSources(HARD_FORK_DIR).length).toBeGreaterThan(0);
	});

	test('no hard-fork source imports the Defuddle facade, compatibility gate, or legacy markdown exporter', () => {
		const violations: string[] = [];
		for (const file of listHardForkSources(HARD_FORK_DIR)) {
			const source = readFileSync(file, 'utf8');
			for (const { pattern, reason } of FORBIDDEN_IMPORT_PATTERNS) {
				if (pattern.test(source)) {
					violations.push(`${file} imports ${reason}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	test('the boundary test actually rejects a forbidden import (self-check)', () => {
		const poisoned = "import { Defuddle } from '../defuddle';";
		const matches = FORBIDDEN_IMPORT_PATTERNS.filter(({ pattern }) =>
			pattern.test(poisoned),
		);
		expect(matches.length).toBeGreaterThan(0);
	});
});
