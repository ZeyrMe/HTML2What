import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');

function run(command: string, args: string[], cwd: string) {
	return spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

describe('RFC-5302 Story C package smoke', () => {
	test('installs the tarball and runs read to exportDocument end to end', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'defuddle-package-smoke-'));
		const pack = run('npm', ['pack', '--ignore-scripts', '--pack-destination', scratch], root);
		expect(pack.status, pack.stderr).toBe(0);
		const filename = pack.stdout.trim().split('\n').at(-1) ?? '';
		expect(filename).toMatch(/^defuddle-.*\.tgz$/);

		const consumer = join(scratch, 'consumer');
		mkdirSync(consumer, { recursive: true });
		writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'smoke-consumer', private: true, type: 'module' }));
		const install = run('npm', [
			'install', join(scratch, filename), '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'
		], consumer);
		const script = [
			"const { read, exportDocument } = await import('defuddle');",
			"const result = await read('<article><h1>Smoke</h1><p>Body</p></article>', { url: 'https://example.test/smoke', useAsync: false });",
			"if (result.status !== 'success') throw new Error(result.error.code);",
			"const output = exportDocument(result.profile, { format: 'gfm' });",
			"if (output.status === 'failure' || !output.output.includes('Body')) throw new Error('export failed');",
			"if (!result.profile.metadata.claims.some((claim) => claim.key === 'title' && claim.value === 'Smoke')) throw new Error('title missing');"
		].join('\n');
		writeFileSync(join(consumer, 'smoke.mjs'), script);
		expect(install.status, install.stderr).toBe(0);
		const execute = run(process.execPath, ['smoke.mjs'], consumer);
		expect(execute.status, execute.stderr).toBe(0);
		expect(existsSync(join(consumer, 'node_modules', 'defuddle', 'docs', 'attribution.md'))).toBe(true);

		const listing = run('tar', ['-tzf', join(scratch, filename)], scratch);
		expect(listing.status, listing.stderr).toBe(0);
		const files = listing.stdout.split('\n').filter(Boolean).map((entry) => entry.replace(/^package\//, ''));
		expect(files).toContain('docs/attribution.md');
		expect(files.some((entry) => /^(tests|fixtures|src|chrome|storage)(\/|$)/.test(entry))).toBe(false);
		const packageJson = JSON.parse(readFileSync(join(consumer, 'node_modules', 'defuddle', 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
		expect(Object.keys(packageJson.exports).sort()).toEqual(['.', './browser', './compat', './compatibility', './full', './hardfork', './node']);
	});
});
