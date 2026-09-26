/**
 * RFC-6201 Story A — hard-fork golden manifest.
 *
 * The new golden baseline: every closed-set export format × every golden
 * fixture is exported through the hard-fork `read` -> `exportDocument`
 * chain and compared byte-for-byte against the checked-in manifest (status,
 * media type and SHA-256 of the output). This manifest — not the legacy
 * 209-fixture Markdown baseline — is the acceptance baseline of the
 * successor engine's exporter contract.
 *
 * Determinism is asserted structurally: two independent runs of the same
 * fixture must produce byte-identical output, and the manifest itself is
 * required to cover the full closed-set product of fixtures × formats.
 *
 * Update mode: `UPDATE_HARD_FORK_GOLDENS=1 npm test -- hard-fork-golden`
 * (or `npm run test:update-hardfork-goldens`) rewrites the expected output
 * files and manifest; a reviewer must approve every byte change.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { read } from '../../src/hard-fork/node';
import { exportDocument } from '../../src/hard-fork/export';
import type {
	HardForkExportFormat,
	HardForkExportResult,
} from '../../src/hard-fork/contracts';
import { HARD_FORK_EXPORT_FORMATS } from '../../src/hard-fork/contracts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const goldenRoot = join(__dirname, '..', 'golden', 'hard-fork');
const fixturesDir = join(goldenRoot, 'fixtures');
const expectedDir = join(goldenRoot, 'expected');
const manifestPath = join(goldenRoot, 'manifest.json');

const UPDATE = process.env.UPDATE_HARD_FORK_GOLDENS === '1';

const OUTPUT_EXTENSIONS: Record<HardForkExportFormat, string> = {
	commonmark: 'md',
	gfm: 'md',
	obsidian: 'md',
	html: 'html',
	plain: 'txt',
};

interface GoldenEntry {
	readonly fixture: string;
	readonly format: HardForkExportFormat;
	readonly status: 'success' | 'lossy';
	readonly mediaType: string;
	readonly outputFile: string;
	readonly sha256: string;
}

interface GoldenManifest {
	readonly manifestVersion: 1;
	readonly fixtures: readonly string[];
	readonly formats: readonly HardForkExportFormat[];
	readonly entries: readonly GoldenEntry[];
}

function listFixtures(): string[] {
	return ['basic-article', 'lists-and-quotes', 'table-data', 'inline-typography'];
}

function outputFileName(fixture: string, format: HardForkExportFormat): string {
	return `${fixture}.${format}.${OUTPUT_EXTENSIONS[format]}`;
}

function sha256(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function runExport(
	fixture: string,
	format: HardForkExportFormat,
): Promise<HardForkExportResult> {
	const html = readFileSync(join(fixturesDir, `${fixture}.html`), 'utf8');
	const url = 'https://example.com/golden/hard-fork';
	const readResult = await read(html, { url });
	if (readResult.status !== 'success') {
		throw new Error(
			`golden fixture '${fixture}' failed to read: ${JSON.stringify(readResult.error)}`,
		);
	}
	return exportDocument(readResult.profile, { format });
}

async function buildManifest(): Promise<GoldenManifest> {
	const fixtures = listFixtures();
	const entries: GoldenEntry[] = [];
	for (const fixture of fixtures) {
		for (const format of HARD_FORK_EXPORT_FORMATS) {
			const outcome = await runExport(fixture, format);
			if (outcome.status === 'failure') {
				throw new Error(
					`golden fixture '${fixture}' failed to export as '${format}': ${JSON.stringify(outcome.error)}`,
				);
			}
			entries.push({
				fixture,
				format,
				status: outcome.status,
				mediaType: outcome.mediaType,
				outputFile: `expected/${outputFileName(fixture, format)}`,
				sha256: sha256(outcome.output),
			});
			if (UPDATE) {
				mkdirSync(expectedDir, { recursive: true });
				writeFileSync(join(expectedDir, outputFileName(fixture, format)), outcome.output, 'utf8');
			}
		}
	}
	const manifest: GoldenManifest = {
		manifestVersion: 1,
		fixtures,
		formats: [...HARD_FORK_EXPORT_FORMATS],
		entries,
	};
	if (UPDATE) {
		writeFileSync(manifestPath, `${JSON.stringify(manifest, null, '\t')}\n`, 'utf8');
	}
	return manifest;
}

describe('RFC-6201 Story A: hard-fork golden manifest', () => {
	test('golden outputs match the manifest byte-for-byte', async () => {
		const manifest = await buildManifest();
		if (UPDATE) return; // just rewrote the baseline
		expect(existsSync(manifestPath)).toBe(true);
		const checked: GoldenManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
		expect(checked.manifestVersion).toBe(1);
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
			const output = readFileSync(join(goldenRoot, frozen.outputFile), 'utf8');
			expect(sha256(output), `${entry.fixture}/${entry.format} output bytes`).toBe(entry.sha256);
		}
	});

	test('exports are deterministic across two independent runs', async () => {
		for (const fixture of listFixtures()) {
			for (const format of HARD_FORK_EXPORT_FORMATS) {
				const first = await runExport(fixture, format);
				const second = await runExport(fixture, format);
				expect(first.status).not.toBe('failure');
				if (first.status === 'failure') continue;
				if (first.status === 'lossy' && second.status === 'lossy') {
					expect(second.degradations).toEqual(first.degradations);
				}
				expect(second).toEqual(first);
			}
		}
	});

	test('manifest covers the full closed-set product of fixtures and formats', async () => {
		const manifest = await buildManifest();
		expect(manifest.formats).toEqual([...HARD_FORK_EXPORT_FORMATS]);
		for (const fixture of manifest.fixtures) {
			for (const format of HARD_FORK_EXPORT_FORMATS) {
				expect(
					manifest.entries.some(
						(entry) => entry.fixture === fixture && entry.format === format,
					),
					`${fixture}/${format} present`,
				).toBe(true);
			}
		}
	});
});
