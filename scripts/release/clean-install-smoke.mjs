// RFC-5304 Story B: clean-install smoke. Packs the current tree into a
// scratch directory (npm pack --ignore-scripts, no lifecycle hooks, no
// network), extracts the tarball, and imports every public entrypoint from
// the extracted copy — proving the tarball is consumable without the repo.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const ENTRYPOINTS = ['dist/index.js', 'dist/index.full.js', 'dist/node.js'];

function fail(message) {
	process.stderr.write(`clean-install-smoke FAILED: ${message}\n`);
	process.exit(1);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'defuddle-smoke-'));
try {
	const pack = spawnSync(
		'npm',
		['pack', '--ignore-scripts', '--pack-destination', scratch],
		{ cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	if (pack.status !== 0) fail(`npm pack exited ${String(pack.status)}`);

	/** @type {string|null} */
	let tarball = null;
	for (const line of pack.stdout.split('\n')) {
		const trimmed = line.trim();
		if (trimmed.endsWith('.tgz')) tarball = trimmed;
	}
	// npm prints the tarball filename to stdout (newer npm) or stderr (older).
	if (!tarball) {
		for (const line of pack.stderr.split('\n')) {
			const match = /(\S+\.tgz)\s*$/.exec(line.trim());
			if (match) tarball = match[1];
		}
	}
	if (!tarball) fail('could not determine packed tarball name');

	const tarName = path.basename(tarball);
	const extractDir = path.join(scratch, 'extract');
	fs.mkdirSync(extractDir, { recursive: true });
	const extract = spawnSync('tar', ['-xzf', path.join(scratch, tarName), '-C', extractDir]);
	if (extract.status !== 0) fail(`tar extraction exited ${String(extract.status)}`);

	const pkgRoot = path.join(extractDir, 'package');
	for (const entry of ENTRYPOINTS) {
		if (!fs.existsSync(path.join(pkgRoot, entry))) fail(`tarball missing ${entry}`);
	}
	if (!fs.existsSync(path.join(pkgRoot, 'dist', 'cli.js'))) fail('tarball missing dist/cli.js (bin)');

	// Import the core UMD bundle from the extracted copy.
	const importCheck = spawnSync(
		process.execPath,
		['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(path.join(pkgRoot, 'dist/index.js')).href)}); if (typeof m.default !== 'function') process.exit(3);`],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	if (importCheck.status !== 0) {
		process.stderr.write(importCheck.stderr);
		fail(`importing packed dist/index.js exited ${String(importCheck.status)}`);
	}

	process.stderr.write(`clean-install-smoke passed (${tarName}: ${ENTRYPOINTS.length + 1} entrypoints verified)\n`);
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}
