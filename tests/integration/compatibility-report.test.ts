import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const sourceReport = resolve(__dirname, '../../scripts/compatibility/compatibility-report.mjs');
const sourceClassifier = resolve(__dirname, '../../scripts/compatibility/diff-classifier.mjs');
const HASHES = {
	fixture: 'a'.repeat(64),
	markdown: 'b'.repeat(64),
	profile: 'c'.repeat(64),
};

interface Artifact {
	path: string;
	sha256: string;
}

interface ManifestEntry {
	fixture: Artifact;
	expectedMarkdown: Artifact;
	profileArtifacts: Artifact[];
	diagnosticsArtifact: Artifact | null;
}

interface Manifest {
	schemaVersion: number;
	tool: string;
	story: string;
	fixtureDirectory: string;
	expectedDirectory: string;
	intermediateDirectory: string;
	counts: { fixtures: number; expectedMarkdown: number; profileArtifacts: number };
	entries: ManifestEntry[];
}

interface AllowlistEntry {
	fixture: string;
	path: string;
	category: string;
	reason: string;
	rfc: string;
	reviewer: string;
	expires: string;
}

function manifest(overrides: Partial<ManifestEntry> = {}): Manifest {
	const entry: ManifestEntry = {
		fixture: { path: 'tests/fixtures/article.html', sha256: HASHES.fixture },
		expectedMarkdown: { path: 'tests/expected/article.md', sha256: HASHES.markdown },
		profileArtifacts: [],
		diagnosticsArtifact: null,
		...overrides,
	};
	return {
		schemaVersion: 1,
		tool: 'scripts/compatibility/baseline-manifest.mjs',
		story: 'RFC-5103/Story-A',
		fixtureDirectory: 'tests/fixtures',
		expectedDirectory: 'tests/expected',
		intermediateDirectory: 'tests/expected/intermediate',
		counts: {
			fixtures: 1,
			expectedMarkdown: 1,
			profileArtifacts: entry.profileArtifacts.length + (entry.diagnosticsArtifact === null ? 0 : 1),
		},
		entries: [entry],
	};
}

function withTree(run: (root: string, command: (...args: string[]) => SpawnSyncReturns<string>) => void): void {
	const root = mkdtempSync(join(tmpdir(), 'compatibility-report-'));
	const report = join(root, 'scripts/compatibility/compatibility-report.mjs');
	const classifier = join(root, 'scripts/compatibility/diff-classifier.mjs');
	mkdirSync(dirname(report), { recursive: true });
	copyFileSync(sourceReport, report);
	copyFileSync(sourceClassifier, classifier);
	mkdirSync(join(root, 'inputs'), { recursive: true });
	const command = (...args: string[]) => spawnSync(process.execPath, [report, ...args], {
		cwd: root,
		encoding: 'utf8',
	});
	try {
		run(root, command);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

function writeJson(root: string, relativePath: string, value: unknown): string {
	const target = join(root, relativePath);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, `${JSON.stringify(value, null, '\t')}\n`);
	return relativePath;
}

function allowEntry(path: string, category: string, reason = 'reviewed'): AllowlistEntry {
	return {
		fixture: 'tests/fixtures/article.html',
		path,
		category,
		reason,
		rfc: 'RFC-5103',
		reviewer: 'report-reviewer',
		expires: '2999-12-31',
	};
}

function runReport(
	root: string,
	command: (...args: string[]) => SpawnSyncReturns<string>,
	baseline: Manifest,
	current: Manifest,
	options: { allowlist?: AllowlistEntry[]; classifications?: Array<{ fixture: string; path: string; category: string }>; maxDetailChars?: number } = {},
) {
	const baselinePath = writeJson(root, 'inputs/baseline.json', baseline);
	const currentPath = writeJson(root, 'inputs/current.json', current);
	const args = ['--baseline', baselinePath, '--current', currentPath, '--json'];
	if (options.allowlist !== undefined) {
		writeJson(root, 'inputs/allowlist.json', { schemaVersion: 1, policy: 'test', entries: options.allowlist });
		args.push('--allowlist', 'inputs/allowlist.json');
	}
	if (options.classifications !== undefined) {
		writeJson(root, 'inputs/classifications.json', options.classifications);
		args.push('--classifications', 'inputs/classifications.json');
	}
	if (options.maxDetailChars !== undefined) args.push('--max-detail-chars', String(options.maxDetailChars));
	return command(...args);
}

describe('RFC-5103 Story C compatibility report', () => {
	test('emits a deterministic clean report and never writes golden files', () => withTree((root, command) => {
		const golden = join(root, 'tests/expected/sentinel.md');
		mkdirSync(dirname(golden), { recursive: true });
		writeFileSync(golden, 'do not touch\n');
		const current = manifest();
		const first = runReport(root, command, current, current);
		const second = runReport(root, command, current, current);
		expect(first.status).toBe(0);
		expect(second.stdout).toBe(first.stdout);
		const report = JSON.parse(first.stdout);
		expect(report.summary.totals).toEqual({ diffs: 0, allowed: 0, unregistered: 0, breaking: 0 });
		expect(report.summary.byKind).toEqual({
			markdown: { total: 0, allowed: 0, unregistered: 0, breaking: 0 },
			profile: { total: 0, allowed: 0, unregistered: 0, breaking: 0 },
			diagnostics: { total: 0, allowed: 0, unregistered: 0, breaking: 0 },
			fixture: { total: 0, allowed: 0, unregistered: 0, breaking: 0 },
		});
		expect(readFileSync(golden, 'utf8')).toBe('do not touch\n');
		expect(existsSync(join(root, 'tests/expected/markdown-current-manifest.json'))).toBe(false);
	}));

	test('reports markdown/profile/fixture diffs with grouped counts and no hash or body', () => withTree((root, command) => {
		const baseline = manifest({
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: HASHES.profile }],
		});
		const current = manifest({
			fixture: { path: 'tests/fixtures/article.html', sha256: 'd'.repeat(64) },
			expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'e'.repeat(64) },
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: 'f'.repeat(64) }],
		});
		const result = runReport(root, command, baseline, current, { maxDetailChars: 20 });
		expect(result.status).toBe(1);
		const report = JSON.parse(result.stdout);
		expect(report.summary.totals).toEqual({ diffs: 3, allowed: 0, unregistered: 3, breaking: 0 });
		expect(report.summary.byKind.markdown.total).toBe(1);
		expect(report.summary.byKind.profile.total).toBe(1);
		expect(report.summary.byKind.fixture.total).toBe(1);
		for (const item of report.items) {
			expect(item.fixture.length).toBeLessThanOrEqual(20);
			expect(item.path.length).toBeLessThanOrEqual(20);
			expect(item.summary.length).toBeLessThanOrEqual(20);
			expect(item.summary.endsWith('…')).toBe(true);
		}
		expect(result.stdout).not.toContain('aaaaaaaa');
		expect(result.stdout).not.toContain('eeeeeeee');
		expect(result.stdout).not.toContain('article body secret');
	}));

	test('groups diagnostics artifact changes separately', () => withTree((root, command) => {
		const baseline = manifest({
			diagnosticsArtifact: { path: 'tests/expected/article.diagnostics.json', sha256: 'c'.repeat(64) },
		});
		const current = manifest({
			diagnosticsArtifact: { path: 'tests/expected/article.diagnostics.json', sha256: 'd'.repeat(64) },
		});
		const result = runReport(root, command, baseline, current);
		expect(result.status).toBe(1);
		const report = JSON.parse(result.stdout);
		expect(report.summary.byKind.diagnostics).toEqual({ total: 1, allowed: 0, unregistered: 1, breaking: 0 });
		expect(report.summary.totals).toMatchObject({ diffs: 1, unregistered: 1 });
		expect(report.items[0]).toMatchObject({ kind: 'diagnostics', category: 'byte', status: 'unregistered' });
	}));

	test('allows reviewed semantic/defect changes only with matching classifications and hides allowlist secrets', () => withTree((root, command) => {
		const baseline = manifest({
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: HASHES.profile }],
		});
		const current = manifest({
			fixture: { path: 'tests/fixtures/article.html', sha256: 'd'.repeat(64) },
			expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'e'.repeat(64) },
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: 'f'.repeat(64) }],
		});
		const paths = [
			'tests/fixtures/article.html',
			'tests/expected/article.md',
			'tests/expected/intermediate/article.profile.json',
		] as const;
		const classifications = [
			{ fixture: 'tests/fixtures/article.html', path: paths[0], category: 'defect' },
			{ fixture: 'tests/fixtures/article.html', path: paths[1], category: 'semantic' },
			{ fixture: 'tests/fixtures/article.html', path: paths[2], category: 'byte' },
		];
		const result = runReport(root, command, baseline, current, {
			classifications,
			allowlist: [
				allowEntry(paths[0], 'defect', 'SUPER_SECRET_REVIEW_NOTE'),
				allowEntry(paths[1], 'semantic', 'SUPER_SECRET_REVIEW_NOTE'),
				allowEntry(paths[2], 'byte', 'SUPER_SECRET_REVIEW_NOTE'),
			],
		});
		expect(result.status).toBe(0);
		const report = JSON.parse(result.stdout);
		expect(report.items.every((item: { status: string }) => item.status === 'allowed')).toBe(true);
		expect(result.stdout).not.toContain('SUPER_SECRET_REVIEW_NOTE');
		expect(result.stdout).not.toContain('dddddddd');
	}));

	test.each([8, 4097, 'abc'])('rejects invalid max-detail-chars %s with usage error', (value) => withTree((root, command) => {
		const current = manifest();
		const baselinePath = writeJson(root, 'inputs/baseline.json', current);
		const currentPath = writeJson(root, 'inputs/current.json', current);
		const result = command('--baseline', baselinePath, '--current', currentPath, '--max-detail-chars', String(value), '--json');
		expect(result.status).toBe(2);
	}));
});
