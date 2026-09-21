import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const sourceScript = resolve(__dirname, '../../scripts/compatibility/diff-classifier.mjs');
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
		counts: { fixtures: 1, expectedMarkdown: 1, profileArtifacts: entry.profileArtifacts.length },
		entries: [entry],
	};
}

function withTree(run: (root: string, command: (...args: string[]) => SpawnSyncReturns<string>) => void): void {
	const root = mkdtempSync(join(tmpdir(), 'compatibility-diff-'));
	const script = join(root, 'scripts/compatibility/diff-classifier.mjs');
	mkdirSync(dirname(script), { recursive: true });
	copyFileSync(sourceScript, script);
	mkdirSync(join(root, 'inputs'), { recursive: true });
	const command = (...args: string[]) => spawnSync(process.execPath, [script, ...args], {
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

function writeInputs(root: string, baseline: Manifest, current: Manifest): { baseline: string; current: string } {
	return {
		baseline: writeJson(root, 'inputs/baseline.json', baseline),
		current: writeJson(root, 'inputs/current.json', current),
	};
}

function allowlistFor(entries: AllowlistEntry[]): { schemaVersion: number; policy: string; entries: AllowlistEntry[] } {
	return {
		schemaVersion: 1,
		policy: 'Test policy',
		entries,
	};
}

function allowEntry(path: string, category: string): AllowlistEntry {
	return {
		fixture: 'tests/fixtures/article.html',
		path,
		category,
		reason: 'Reviewed compatibility exception',
		rfc: 'RFC-5103',
		reviewer: 'test-reviewer',
		expires: '2999-12-31',
	};
}

function runWithFiles(
	root: string,
	command: (...args: string[]) => SpawnSyncReturns<string>,
	baseline: Manifest,
	current: Manifest,
	options: { allowlist?: AllowlistEntry[]; classifications?: Array<{ fixture: string; path: string; category: string }> } = {},
) {
	const inputs = writeInputs(root, baseline, current);
	const args = ['--baseline', inputs.baseline, '--current', inputs.current, '--json'];
	if (options.allowlist !== undefined) {
		writeJson(root, 'inputs/allowlist.json', allowlistFor(options.allowlist));
		args.push('--allowlist', 'inputs/allowlist.json');
	}
	if (options.classifications !== undefined) {
		writeJson(root, 'inputs/classifications.json', options.classifications);
		args.push('--classifications', 'inputs/classifications.json');
	}
	return command(...args);
}

describe('RFC-5103 Story B compatibility diff classifier', () => {
	test('is clean and byte-deterministic when manifests match', () => withTree((root, command) => {
		const current = manifest();
		const first = runWithFiles(root, command, current, current);
		const second = runWithFiles(root, command, current, current);
		expect(first.status).toBe(0);
		expect(second.status).toBe(0);
		expect(second.stdout).toBe(first.stdout);
		expect(JSON.parse(first.stdout)).toMatchObject({ summary: { diffs: 0, allowed: 0, unregistered: 0, breaking: 0, exitCode: 0 }, items: [] });
	}));

	test('classifies fixture, markdown and profile hash changes as byte by default', () => withTree((root, command) => {
		const baseline = manifest({
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: HASHES.profile }],
		});
		const current = manifest({
			fixture: { path: 'tests/fixtures/article.html', sha256: 'd'.repeat(64) },
			expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'e'.repeat(64) },
			profileArtifacts: [{ path: 'tests/expected/intermediate/article.profile.json', sha256: 'f'.repeat(64) }],
		});
		const result = runWithFiles(root, command, baseline, current);
		expect(result.status).toBe(1);
		const report = JSON.parse(result.stdout);
		expect(report.items).toEqual([
			{ fixture: 'tests/fixtures/article.html', path: 'tests/expected/article.md', kind: 'markdown', category: 'byte', status: 'unregistered' },
			{ fixture: 'tests/fixtures/article.html', path: 'tests/expected/intermediate/article.profile.json', kind: 'profile', category: 'byte', status: 'unregistered' },
			{ fixture: 'tests/fixtures/article.html', path: 'tests/fixtures/article.html', kind: 'fixture', category: 'byte', status: 'unregistered' },
		]);
		expect(report.summary).toMatchObject({ diffs: 3, allowed: 0, unregistered: 3, breaking: 0, exitCode: 1 });
		expect(result.stdout).not.toContain('aaaaaaaa');
	}));

	test('requires explicit classification and allowlist for semantic/defect changes', () => withTree((root, command) => {
		const baseline = manifest();
		const current = manifest({ expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'd'.repeat(64) } });
		const classification = [{ fixture: 'tests/fixtures/article.html', path: 'tests/expected/article.md', category: 'semantic' }];
		const withoutAllowlist = runWithFiles(root, command, baseline, current, { classifications: classification });
		expect(withoutAllowlist.status).toBe(1);
		expect(JSON.parse(withoutAllowlist.stdout).items[0]).toMatchObject({ category: 'semantic', status: 'unregistered' });
		const allowed = runWithFiles(root, command, baseline, current, {
			classifications: classification,
			allowlist: [allowEntry('tests/expected/article.md', 'semantic')],
		});
		expect(allowed.status).toBe(0);
		expect(JSON.parse(allowed.stdout).items[0]).toMatchObject({ category: 'semantic', status: 'allowed' });
		const implicitAstEquivalence = runWithFiles(root, command, baseline, current, {
			allowlist: [allowEntry('tests/expected/article.md', 'semantic')],
		});
		expect(implicitAstEquivalence.status).toBe(1);
	}));

	test('never passes a breaking classification, even when registered', () => withTree((root, command) => {
		const baseline = manifest();
		const current = manifest({ expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'd'.repeat(64) } });
		const entry = allowEntry('tests/expected/article.md', 'breaking');
		const result = runWithFiles(root, command, baseline, current, {
			classifications: [{ fixture: entry.fixture, path: entry.path, category: 'breaking' }],
			allowlist: [entry],
		});
		expect(result.status).toBe(1);
		expect(JSON.parse(result.stdout).items[0]).toMatchObject({ category: 'breaking', status: 'breaking' });
	}));

	test.each([
		['expired entry', (entry: AllowlistEntry): void => { entry.expires = '2020-01-01'; }],
		['invalid RFC', (entry: AllowlistEntry): void => { entry.rfc = '5103'; }],
		['invalid category', (entry: AllowlistEntry): void => { entry.category = 'unknown'; }],
		['unknown field', (entry: AllowlistEntry): void => { (entry as AllowlistEntry & { extra?: boolean }).extra = true; }],
		['duplicate key', (_entry: AllowlistEntry): void => undefined],
	] as const)('rejects %s in allowlist', (_label, mutate) => withTree((root, command) => {
		const baseline = manifest();
		const current = manifest({ expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'd'.repeat(64) } });
		const entry = allowEntry('tests/expected/article.md', 'byte');
		mutate(entry);
		const entries = _label === 'duplicate key' ? [entry, { ...entry }] : [entry];
		const result = runWithFiles(root, command, baseline, current, { allowlist: entries });
		expect(result.status).toBe(1);
	}));

	test('rejects stale allowlist/classification entries and manifest set or schema drift', () => withTree((root, command) => {
		const baseline = manifest();
		const current = manifest({ expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'd'.repeat(64) } });
		const staleAllowlist = runWithFiles(root, command, baseline, current, {
			allowlist: [allowEntry('tests/expected/unchanged.md', 'byte')],
		});
		expect(staleAllowlist.status).toBe(1);
		const staleClassification = runWithFiles(root, command, baseline, current, {
			classifications: [{ fixture: 'tests/fixtures/article.html', path: 'tests/expected/unchanged.md', category: 'semantic' }],
		});
		expect(staleClassification.status).toBe(1);
		const missingFixture = manifest();
		missingFixture.entries[0]!.fixture.path = 'tests/fixtures/other.html';
		expect(runWithFiles(root, command, baseline, missingFixture).status).toBe(1);
		const unknownField = manifest() as Manifest & { extra?: boolean };
		unknownField.extra = true;
		expect(runWithFiles(root, command, unknownField, unknownField).status).toBe(1);
		const invalidHash = manifest();
		invalidHash.entries[0]!.fixture.sha256 = 'not-a-hash';
		expect(runWithFiles(root, command, invalidHash, invalidHash).status).toBe(1);
	}));

	test('returns usage error for missing required arguments and rejects unsafe paths', () => withTree((root, command) => {
		const missing = command('--json');
		expect(missing.status).toBe(2);
		const baseline = manifest();
		const current = manifest({ expectedMarkdown: { path: 'tests/expected/article.md', sha256: 'd'.repeat(64) } });
		const inputs = writeInputs(root, baseline, current);
		const unsafe = command('--baseline', '/tmp/baseline.json', '--current', inputs.current, '--json');
		expect(unsafe.status).toBe(1);
	}));
});
