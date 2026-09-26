/**
 * RFC-6201 Story D — full-fixture hard-fork manifest.
 *
 * The legacy 209-fixture Markdown/`tests/expected` baseline is not the
 * acceptance baseline of this fork. This test walks *every* HTML fixture in
 * `tests/fixtures` through the hard-fork `read` -> validated Profile ->
 * `exportDocument` chain for the closed set of export formats and freezes
 * the result in a single auditable, deterministic manifest at
 * `tests/golden/hard-fork/full-manifest.json`.
 *
 * Each fixture × format entry records status, media type and the SHA-256 of
 * the exported output. No per-fixture output files are written — the digest
 * is the baseline — so the manifest stays a low-noise, reviewable diff.
 *
 * Failures are never swallowed: a fixture that `read` cannot handle is
 * recorded in `failedFixtures` and the run stops with a failure, both in
 * update mode and in comparison mode.
 *
 * Update mode: `UPDATE_HARD_FORK_FULL_MANIFEST=1 npm test -- hard-fork-full-manifest`
 * (or `npm run test:update-hardfork-full-manifest`).
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import type {
	HardForkExportFormat,
	HardForkExportResult,
} from '../../src/hard-fork/contracts';
import { HARD_FORK_EXPORT_FORMATS } from '../../src/hard-fork/contracts';
import { getFixtures } from '../helpers';
import { getString, isRecord } from '../../src/utils/unknown';

const __dirname = dirname(fileURLToPath(import.meta.url));
const goldenRoot = join(__dirname, '..', 'golden', 'hard-fork');
const manifestPath = join(goldenRoot, 'full-manifest.json');

const UPDATE = process.env.UPDATE_HARD_FORK_FULL_MANIFEST === '1';
const FULL_MANIFEST_TEST_TIMEOUT_MS = 120_000;

export const FULL_MANIFEST_VERSION = 1;

export interface FullManifestEntry {
	readonly fixture: string;
	readonly format: HardForkExportFormat;
	readonly status: 'success' | 'lossy';
	readonly mediaType: string;
	readonly sha256: string;
	readonly degradations: readonly string[];
}

export interface FullManifestFailedFixture {
	readonly fixture: string;
	readonly stage: 'read' | 'export';
	readonly format: HardForkExportFormat | null;
	readonly code: string;
	readonly message: string;
}

export interface FullManifestSummary {
	readonly fixtureCount: number;
	readonly formatCount: number;
	readonly entryCount: number;
	readonly statusCounts: Readonly<Record<'success' | 'lossy', number>>;
	readonly degradationCounts: Readonly<Record<string, number>>;
}

export interface FullManifest {
	readonly manifestVersion: typeof FULL_MANIFEST_VERSION;
	readonly fixtureCount: number;
	readonly fixtures: readonly string[];
	readonly formats: readonly HardForkExportFormat[];
	readonly failedFixtures: readonly FullManifestFailedFixture[];
	readonly summary: FullManifestSummary;
	readonly entries: readonly FullManifestEntry[];
}

function sha256(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Reads the fixture frontmatter URL convention used by the retired fixture gate. */
function fixtureUrl(html: string, path: string): string {
	const frontmatterMatch = html.match(/<!--\s*(\{"url":.*?\})\s*-->/);
	const frontmatterJson = frontmatterMatch?.[1];
	const parsedFrontmatter: unknown = frontmatterJson ? JSON.parse(frontmatterJson) : {};
	const frontmatter = isRecord(parsedFrontmatter) ? parsedFrontmatter : {};
	const urlName = basename(path, '.html').replace(/^[a-z]+--/, '');
	return getString(frontmatter, 'url') || `https://${urlName}`;
}

export async function buildFullManifest(): Promise<FullManifest> {
	const fixtureRecords = getFixtures().sort((left, right) => left.name.localeCompare(right.name));
	const fixtures = fixtureRecords.map(({ name }) => name);
	const entries: FullManifestEntry[] = [];
	const failedFixtures: FullManifestFailedFixture[] = [];
	const statusCounts = { success: 0, lossy: 0 };
	const degradationCounts: Record<string, number> = {};

	for (const { name, path } of fixtureRecords) {
		const html = readFileSync(path, 'utf8');
		const url = fixtureUrl(html, path);
		const readResult = await read(html, { url });
		if (readResult.status !== 'success') {
			failedFixtures.push({
				fixture: name,
				stage: 'read',
				format: null,
				code: readResult.error.code,
				message: readResult.error.message,
			});
			continue;
		}
		for (const format of HARD_FORK_EXPORT_FORMATS) {
			const outcome: HardForkExportResult = exportDocument(readResult.profile, { format });
			if (outcome.status === 'failure') {
				failedFixtures.push({
					fixture: name,
					stage: 'export',
					format,
					code: outcome.error.code,
					message: outcome.error.message,
				});
				continue;
			}
			const degradations = outcome.status === 'lossy'
				? [...new Set(outcome.degradations.map((degradation) => `${degradation.kind}:${degradation.strategy}`))].sort()
				: [];
			statusCounts[outcome.status] += 1;
			for (const code of degradations) {
				degradationCounts[code] = (degradationCounts[code] ?? 0) + 1;
			}
			entries.push({
				fixture: name,
				format,
				status: outcome.status,
				mediaType: outcome.mediaType,
				sha256: sha256(outcome.output),
				degradations,
			});
		}
	}

	const manifest: FullManifest = {
		manifestVersion: FULL_MANIFEST_VERSION,
		fixtureCount: fixtures.length,
		fixtures,
		formats: [...HARD_FORK_EXPORT_FORMATS],
		failedFixtures,
		summary: {
			fixtureCount: fixtures.length,
			formatCount: HARD_FORK_EXPORT_FORMATS.length,
			entryCount: entries.length,
			statusCounts,
			degradationCounts: Object.fromEntries(Object.entries(degradationCounts).sort(([a], [b]) => a.localeCompare(b))),
		},
		entries,
	};

	if (UPDATE) {
		mkdirSync(goldenRoot, { recursive: true });
		writeFileSync(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`, 'utf8');
	}
	return manifest;
}

describe('RFC-6201 Story D: full-fixture hard-fork manifest', () => {
	test('full manifest matches the current run over every fixture and format', async () => {
		const manifest = await buildFullManifest();
		if (UPDATE) {
			// Stop after a rewrite: a reviewer must approve every byte change.
			expect(manifest.failedFixtures, 'failed fixtures must be inspected, not swallowed').toEqual([]);
			return;
		}
		expect(existsSync(manifestPath), 'full-manifest.json missing; run npm run test:update-hardfork-full-manifest').toBe(true);
		const checked: FullManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

		// No read/export failures are tolerated: failures must be fixed or
		// explicitly surfaced, never baked into the baseline silently.
		expect(manifest.failedFixtures, 'unexpected read/export failures').toEqual([]);
		expect(checked.failedFixtures, 'baseline must not contain failed fixtures').toEqual([]);

		expect(checked.manifestVersion).toBe(FULL_MANIFEST_VERSION);
		expect(checked.fixtureCount).toBe(manifest.fixtureCount);
		expect(checked.fixtures).toEqual(manifest.fixtures);
		expect(checked.formats).toEqual([...HARD_FORK_EXPORT_FORMATS]);
		expect(checked.summary).toEqual(manifest.summary);
		expect(checked.entries.length).toBe(manifest.entries.length);

		for (const entry of manifest.entries) {
			const frozen = checked.entries.find(
				(candidate) =>
					candidate.fixture === entry.fixture && candidate.format === entry.format,
			);
			expect(frozen, `manifest entry ${entry.fixture}/${entry.format}`).toBeDefined();
			if (frozen === undefined) continue;
			expect(frozen.status, `${entry.fixture}/${entry.format} status`).toBe(entry.status);
			expect(frozen.mediaType, `${entry.fixture}/${entry.format} mediaType`).toBe(entry.mediaType);
			expect(frozen.sha256, `${entry.fixture}/${entry.format} sha256`).toBe(entry.sha256);
			expect(frozen.degradations, `${entry.fixture}/${entry.format} degradations`).toEqual(entry.degradations);
		}
	}, FULL_MANIFEST_TEST_TIMEOUT_MS);

	test('fixture set and format set are closed and fully covered', async () => {
		const manifest = await buildFullManifest();
		const fixtureFiles = getFixtures().map(({ name }) => name).sort();
		expect(manifest.fixtureCount).toBe(fixtureFiles.length);
		expect(manifest.fixtures).toEqual(fixtureFiles);
		expect(manifest.formats).toEqual([...HARD_FORK_EXPORT_FORMATS]);
		expect(manifest.summary.entryCount).toBe(fixtureFiles.length * HARD_FORK_EXPORT_FORMATS.length);
		for (const fixture of manifest.fixtures) {
			for (const format of HARD_FORK_EXPORT_FORMATS) {
				expect(
					manifest.entries.some(
						(entry) => entry.fixture === fixture && entry.format === format,
					),
					`${fixture}/${format} present in full manifest`,
				).toBe(true);
			}
		}
	}, FULL_MANIFEST_TEST_TIMEOUT_MS);

	test('digests are deterministic across two independent runs', async () => {
		const first = await buildFullManifest();
		const second = await buildFullManifest();
		expect(second.entries).toEqual(first.entries);
		expect(second.summary).toEqual(first.summary);
	}, FULL_MANIFEST_TEST_TIMEOUT_MS);
});
