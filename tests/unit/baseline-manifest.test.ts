import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const sourceScript = resolve(__dirname, '../../scripts/compatibility/baseline-manifest.mjs');

function withTree(run: (root: string, command: (...args: string[]) => SpawnSyncReturns<string>) => void): void {
	const root = mkdtempSync(join(tmpdir(), 'markdown-baseline-'));
	const script = join(root, 'scripts/compatibility/baseline-manifest.mjs');
	mkdirSync(dirname(script), { recursive: true });
	mkdirSync(join(root, 'tests/fixtures'), { recursive: true });
	mkdirSync(join(root, 'tests/expected/intermediate'), { recursive: true });
	copyFileSync(sourceScript, script);
	writeFileSync(join(root, 'tests/fixtures/b.html'), '<p>B</p>');
	writeFileSync(join(root, 'tests/expected/b.md'), 'B\n');
	writeFileSync(join(root, 'tests/fixtures/a.html'), '<p>A</p>');
	writeFileSync(join(root, 'tests/expected/a.md'), 'A\n');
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

function writeBaseline(root: string, command: (...args: string[]) => SpawnSyncReturns<string>): string {
	const target = 'docs/baseline.json';
	expect(command('--write', target).status).toBe(0);
	return join(root, target);
}

describe('RFC-5103 Story A Markdown compatibility baseline', () => {
	test('generates stable, sorted and repeatable manifest bytes without writing golden files', () => withTree((root, command) => {
		const first = command('--generate');
		const second = command('--generate');
		expect(first.status).toBe(0);
		expect(second.stdout).toBe(first.stdout);
		const manifest = JSON.parse(first.stdout);
		expect(manifest.schemaVersion).toBe(1);
		expect(manifest.counts).toEqual({ fixtures: 2, expectedMarkdown: 2, profileArtifacts: 0 });
		expect(manifest.entries.map((entry: { fixture: { path: string } }) => entry.fixture.path)).toEqual([
			'tests/fixtures/a.html', 'tests/fixtures/b.html',
		]);
		const baseline = writeBaseline(root, command);
		const before = readFileSync(baseline, 'utf8');
		expect(command('--check', baseline).status).toBe(0);
		expect(readFileSync(baseline, 'utf8')).toBe(before);
		expect(readFileSync(join(root, 'tests/expected/a.md'), 'utf8')).toBe('A\n');
		expect(existsSync(join(root, 'tests/expected/baseline.json'))).toBe(false);
	}));

	test('records both root-level optional artifacts and intermediate artifacts', () => withTree((root, command) => {
		writeFileSync(join(root, 'tests/expected/a.html'), '<p>A</p>');
		writeFileSync(join(root, 'tests/expected/a.profile.json'), '{}');
		writeFileSync(join(root, 'tests/expected/intermediate/a.html'), '<p>A</p>');
		const result = command('--generate');
		expect(result.status).toBe(0);
		const manifest = JSON.parse(result.stdout);
		expect(manifest.counts.profileArtifacts).toBe(3);
		expect(manifest.entries[0].profileArtifacts.map((artifact: { path: string }) => artifact.path)).toEqual([
			'tests/expected/a.html',
			'tests/expected/a.profile.json',
			'tests/expected/intermediate/a.html',
		]);
	}));

	test.each([
		['fixture without expected', 'tests/expected/a.md'],
		['expected without fixture', 'tests/fixtures/a.html'],
	] as const)('rejects %s', (_label, missing) => withTree((root, command) => {
		rmSync(join(root, missing));
		expect(command('--generate').status).toBe(1);
	}));

	test('rejects orphan optional artifacts and unexpected expected file types', () => withTree((root, command) => {
		const orphan = join(root, 'tests/expected/orphan.profile.json');
		writeFileSync(orphan, '{}');
		expect(command('--generate').status).toBe(1);
		rmSync(orphan);
		writeFileSync(join(root, 'tests/expected/unexpected.txt'), 'unexpected');
		expect(command('--generate').status).toBe(1);
	}));

	test('detects changed expected content without rewriting baseline or golden', () => withTree((root, command) => {
		const baseline = writeBaseline(root, command);
		const before = readFileSync(baseline, 'utf8');
		writeFileSync(join(root, 'tests/expected/a.md'), 'changed\n');
		expect(command('--check', baseline).status).toBe(1);
		expect(readFileSync(baseline, 'utf8')).toBe(before);
		expect(readFileSync(join(root, 'tests/expected/a.md'), 'utf8')).toBe('changed\n');
	}));

	test.each([
		['unknown field', (manifest: Record<string, unknown>) => { manifest.unknown = true; }],
		['invalid hash', (manifest: Record<string, unknown>) => {
			const entries = manifest.entries as Array<{ fixture: { sha256: string } }>;
			entries[0]!.fixture.sha256 = 'invalid';
		}],
		['absolute path', (manifest: Record<string, unknown>) => {
			const entries = manifest.entries as Array<{ fixture: { path: string } }>;
			entries[0]!.fixture.path = '/tmp/outside.html';
		}],
		['traversal path', (manifest: Record<string, unknown>) => {
			const entries = manifest.entries as Array<{ fixture: { path: string } }>;
			entries[0]!.fixture.path = 'tests/fixtures/../../outside.html';
		}],
		['duplicate fixture', (manifest: Record<string, unknown>) => {
			const entries = manifest.entries as Array<{ fixture: { path: string } }>;
			entries.push(structuredClone(entries[0]!));
		}],
	] as const)('rejects manifest with %s', (_label, mutate) => withTree((root, command) => {
		const baseline = writeBaseline(root, command);
		const manifest = JSON.parse(readFileSync(baseline, 'utf8')) as Record<string, unknown>;
		mutate(manifest);
		writeFileSync(baseline, JSON.stringify(manifest));
		expect(command('--check', baseline).status).toBe(1);
	}));

	test('refuses golden, absolute, traversal and symlink write destinations', () => withTree((root, command) => {
		mkdirSync(join(root, 'docs'), { recursive: true });
		symlinkSync(join(root, 'tests/expected'), join(root, 'docs/expected-link'));
		for (const target of [
			'tests/expected/baseline.json',
			join(root, 'docs/absolute.json'),
			'../outside.json',
			'docs/expected-link/baseline.json',
		]) {
			expect(command('--write', target).status, target).toBe(1);
		}
		expect(existsSync(join(root, 'tests/expected/baseline.json'))).toBe(false);
	}));
});
