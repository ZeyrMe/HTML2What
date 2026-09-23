// RFC-5304 Story B / RFC-5302 Story C: clean-install smoke. Packs the
// current tree into a scratch directory (npm pack --ignore-scripts, no
// lifecycle hooks, no network), installs the tarball into a scratch
// consumer (offline, omit optional dependencies), and verifies every
// documented package export entry — not absolute dist paths:
//
//   `defuddle`, `defuddle/browser`, `defuddle/node`
//     → named `read` and `exportDocument` exports must be present.
//   `defuddle/compat`, `defuddle/full`
//     → legacy default export (function/class) must be present.
//
// The install deliberately runs with `--omit=optional` (linkedom/turndown
// absent). The public entries import lazily, so the named/legacy-default
// checks above are valid in that scenario; a full read→export round-trip
// needs the optional DOM adapter and is covered by the Story C package
// smoke test instead. The bin (dist/cli.js) and the documented exports map
// are also verified from the installed copy.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { serializeStable } from './lib/sbom.mjs';

const EXPECTED_EXPORTS = ['.', './browser', './compat', './compatibility', './full', './node'];

/** @type {const} */
const EXPORT_CHECKS = [
	{ id: '.', mode: 'named', script: "typeof m.read === 'function' && typeof m.exportDocument === 'function'" },
	{ id: './browser', mode: 'named', script: "typeof m.read === 'function' && typeof m.exportDocument === 'function'" },
	{ id: './node', mode: 'named', script: "typeof m.read === 'function' && typeof m.exportDocument === 'function'" },
	{ id: './compatibility', mode: 'compatibility', script: "typeof m.checkCompatibility === 'function' && typeof m.CURRENT_COMPATIBILITY_MANIFEST === 'object'" },
	{ id: './compat', mode: 'legacy-default', script: "typeof m.default === 'function'" },
	{ id: './full', mode: 'legacy-default', script: "typeof m.default === 'function'" }
];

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

	const pkgRoot = path.join(installDir, 'node_modules', 'defuddle');
	const installedPkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));

	// The documented exports map must match exactly (no undocumented entries).
	const declaredExports = Object.keys(installedPkg.exports ?? {}).sort();
	if (JSON.stringify(declaredExports) !== JSON.stringify(EXPECTED_EXPORTS)) {
		fail(`installed exports map [${declaredExports.join(', ')}] != documented [${EXPECTED_EXPORTS.join(', ')}]`);
	}

	// The CLI bin must be present in the installed copy.
	const binPath = /** @type {Record<string, string>} */ (installedPkg.bin ?? {}).defuddle;
	if (typeof binPath !== 'string' || !fs.existsSync(path.join(pkgRoot, binPath))) {
		fail('installed package missing the defuddle bin (dist/cli.js)');
	}

	// Verify every documented export entry from the consumer install.
	/** @type {Array<{id: string, mode: string, status: string, detail?: string}>} */
	const entries = [];
	let ok = true;
	for (const check of EXPORT_CHECKS) {
		const spec = check.id === '.' ? 'defuddle' : `defuddle/${check.id.slice(2)}`;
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
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}
