import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('failed release smoke removes its scratch directory before exiting', () => {
	const root = resolve(__dirname, '../..');
	const scratch = mkdtempSync(join(tmpdir(), 'html2what-smoke-cleanup-'));
	try {
		mkdirSync(join(scratch, 'scripts/release/lib'), { recursive: true });
		mkdirSync(join(scratch, 'temp'));
		for (const file of ['scripts/release/clean-install-smoke.mjs', 'scripts/release/lib/sbom.mjs', 'scripts/release/lib/entrypoints.mjs']) {
			cpSync(join(root, file), join(scratch, file));
		}
		// No package.json: npm pack fails after the smoke allocates its scratch.
		const result = spawnSync(process.execPath, ['scripts/release/clean-install-smoke.mjs'], {
			cwd: scratch, encoding: 'utf8', env: { ...process.env, TMPDIR: join(scratch, 'temp'), TMP: join(scratch, 'temp'), TEMP: join(scratch, 'temp') },
		});
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toContain('npm pack exited');
		expect(readdirSync(join(scratch, 'temp')).filter(name => name.startsWith('html2what-engine-smoke-'))).toEqual([]);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
});
