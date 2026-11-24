import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('size gate counts modules behind a small entry and rejects growth there', () => {
	const root = resolve(__dirname, '../..');
	const scratch = mkdtempSync(join(tmpdir(), 'html2what-size-test-'));
	try {
		mkdirSync(join(scratch, 'scripts'));
		mkdirSync(join(scratch, 'dist'));
		symlinkSync(join(root, 'node_modules'), join(scratch, 'node_modules'), 'dir');
		cpSync(join(root, 'scripts/check-bundle-size.mjs'), join(scratch, 'scripts/check-bundle-size.mjs'));
		for (const entry of ['node', 'browser']) {
			writeFileSync(join(scratch, 'dist', `${entry}.js`), 'module.exports = require("./payload");');
		}
		const run = () => spawnSync(process.execPath, ['scripts/check-bundle-size.mjs'], {
			cwd: scratch, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024,
		});
		writeFileSync(join(scratch, 'dist/payload.js'), 'module.exports = "small";');
		const small = run();
		expect(small.status, small.stdout + small.stderr).toBe(0);
		// The previous gate only gzipped the unchanged entry wrappers and passed.
		writeFileSync(join(scratch, 'dist/payload.js'), `module.exports = ${JSON.stringify(randomBytes(300 * 1024).toString('base64'))};`);
		const large = run();
		expect(large.status, large.stdout + large.stderr).toBe(1);
		expect(large.stdout).toMatch(/browser consumer bundle: .*\[OVER\]/);
		expect(large.stdout).toMatch(/node consumer bundle: .*\[OVER\]/);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}, 60_000);
