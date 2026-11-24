// RFC-5304 Story B / RFC-5302 Story C: clean-install smoke. Packs the
// current tree into a scratch directory (npm pack --ignore-scripts, no
// lifecycle hooks, no network), installs the tarball into a scratch
// consumer (offline, omit optional dependencies), and verifies every
// documented package export entry — not absolute dist paths:
//
//   `html2what-engine`, `html2what-engine/browser`, `html2what-engine/node`
//     → named `read` and `exportDocument` exports must be present.
//
// The install deliberately runs with `--omit=optional` (linkedom/temml
// absent). The public entries import lazily, so the named checks above are
// valid in that scenario; a full read→export round-trip
// needs the optional DOM adapter and is covered by the Story C package
// smoke test instead. The bin (dist/cli.js) and the documented exports map
// are also verified from the installed copy.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { serializeStable } from './lib/sbom.mjs';
import { PUBLIC_ENTRYPOINTS, PUBLIC_EXPORT_IDS } from './lib/entrypoints.mjs';

const EXPORT_CHECKS = PUBLIC_ENTRYPOINTS.map((entry) => ({
	...entry,
	mode: entry.check,
	script:
		entry.check === 'named'
			? "typeof m.read === 'function' && typeof m.exportDocument === 'function'"
			: "typeof m.default === 'function'",
}));

function fail(message) {
	throw new Error(`clean-install-smoke FAILED: ${message}`);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'html2what-engine-smoke-'));
try {
	const pack = spawnSync(
		'npm',
		['pack', '--ignore-scripts', '--pack-destination', scratch],
		{ cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	if (pack.status !== 0) fail(`npm pack exited ${String(pack.status)}`);

	/** @type {string|null} */
	let tarball = null;
	for (const stream of [pack.stdout, pack.stderr]) {
		for (const line of stream.split('\n')) {
			if (/^\S+\.tgz$/.test(line.trim())) tarball = line.trim();
		}
	}
	if (!tarball) fail('could not determine packed tarball name');
	const tarName = /** @type {string} */ (tarball);

	const installDir = path.join(scratch, 'consumer');
	fs.mkdirSync(installDir, { recursive: true });
	fs.writeFileSync(
		path.join(installDir, 'package.json'),
		`${JSON.stringify({ name: 'clean-install-smoke-consumer', private: true }, null, '\t')}\n`
	);
	const install = spawnSync(
		'npm',
		[
			'install',
			path.resolve(path.join(scratch, tarName)),
			'--offline',
			'--ignore-scripts',
			'--no-audit',
			'--no-fund',
			'--omit=optional',
			'--no-package-lock'
		],
		{ cwd: installDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
	);
	if (install.status !== 0) {
		process.stderr.write(install.stderr);
		fail(`consumer npm install exited ${String(install.status)}`);
	}

	const pkgRoot = path.join(installDir, 'node_modules', 'html2what-engine');
	const installedPkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));

	// The documented exports map must match exactly (no undocumented entries).
	const declaredExports = Object.keys(installedPkg.exports ?? {}).sort();
	if (JSON.stringify(declaredExports) !== JSON.stringify(PUBLIC_EXPORT_IDS)) {
		fail(`installed exports map [${declaredExports.join(', ')}] != documented [${PUBLIC_EXPORT_IDS.join(', ')}]`);
	}

	// The CLI bin must be present in the installed copy.
	const binPath = /** @type {Record<string, string>} */ (installedPkg.bin ?? {}).html2what;
	if (typeof binPath !== 'string' || !fs.existsSync(path.join(pkgRoot, binPath))) {
		fail('installed package missing the html2what bin (dist/cli.js)');
	}

	// Verify every documented export entry from the consumer install.
	/** @type {Array<{id: string, mode: string, status: string, detail?: string}>} */
	const entries = [];
	let ok = true;
	for (const check of EXPORT_CHECKS) {
		const spec = check.id === '.' ? 'html2what-engine' : `html2what-engine/${check.id.slice(2)}`;
		const probe = spawnSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`const m = await import(${JSON.stringify(spec)}); if (!(${check.script})) process.exit(3);`
			],
			{ cwd: installDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
		);
		if (probe.status === 0) {
			entries.push({ id: check.id, mode: check.mode, status: 'pass' });
		} else {
			ok = false;
			entries.push({
				id: check.id,
				mode: check.mode,
				status: 'fail',
				detail: `import exited ${String(probe.status)}: ${probe.stderr.trim().split('\n').slice(0, 4).join(' | ')}`
			});
		}
	}

	const report = {
		ok,
		tool: 'scripts/release/clean-install-smoke.mjs',
		story: 'RFC-5304/Story-B',
		tarball: tarName,
		install: {
			offline: true,
			omitOptional: true,
			flags: ['--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=optional', '--no-package-lock']
		},
		installed: { name: installedPkg.name, version: installedPkg.version, exports: declaredExports, bin: 'dist/cli.js' },
		entries
	};

	if (process.argv.includes('--json')) {
		process.stdout.write(serializeStable(report));
	} else {
		for (const entry of entries) {
			process.stderr.write(`[${entry.status.toUpperCase()}] ${entry.id} (${entry.mode})${entry.detail ? ` — ${entry.detail}` : ''}\n`);
		}
	}

	if (!ok) {
		const failed = entries.filter((e) => e.status === 'fail').map((e) => e.id);
		fail(`export entries not importable from clean consumer install: ${failed.join(', ')}`);
	}
	process.stderr.write(`clean-install-smoke passed (${tarName}: ${entries.length} export entries + bin + exports map verified)\n`);
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : 'clean-install-smoke failed'}\n`);
	process.exitCode = 1;
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}
