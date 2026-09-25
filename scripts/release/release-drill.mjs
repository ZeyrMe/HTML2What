// RFC-5304 Story C: offline release drill.
//
// Simulates a release without touching the public registry: packs the current
// tree, verifies the tarball's sha512 integrity, installs it from the tarball
// into a scratch consumer (offline, ignore-scripts, no-audit/no-fund), checks
// the installed package name/version/exports, and validates the rollback
// target. Never publishes, never deprecates, never accesses the network.
//
// Modes / flags:
//   node scripts/release/release-drill.mjs                     full drill (pack -> verify -> install -> check)
//   node scripts/release/release-drill.mjs --json              structured JSON report on stdout
//   node scripts/release/release-drill.mjs --write             also write docs/generated/release/drill-report.json
//   node scripts/release/release-drill.mjs --rollback-target X.Y.Z   explicit rollback target (must be
//                                                               valid semver, strictly lower than candidate)
//   node scripts/release/release-drill.mjs --simulate-tamper   deterministic tamper injection: the
//                                                               tarball copy is mutated and the drill
//                                                               must fail the integrity gate BEFORE any
//                                                               install is attempted (non-zero exit).
//
// Invariants:
// - No registry access: `npm pack` is local, the consumer install runs with
//   `--offline --ignore-scripts --no-audit --no-fund --omit=optional`
//   (cache-only; run the drill on a machine that already ran `npm ci`).
// - Deterministic report: fixed key order, no timestamps, no absolute paths.
// - The drill always builds and packs inside an isolated staging copy of the
//   source tree (src, tsconfigs, package metadata, packed docs — with
//   node_modules symlinked in), so the packed artifact — and therefore the
//   recorded size/integrity evidence — is a pure function of the committed
//   source tree, never of a stale or partially rebuilt local `dist/`. The
//   isolation also means the drill never mutates or reads the shared `dist/`
//   while other concurrent test workers may be using it.
// - Scratch directories are always removed (finally), even on failure.
// - Fail-closed: any failed step short-circuits the rest and exits non-zero.
// - The drill is evidence only; real publish stays in the tag workflow.

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { serializeStable } from './lib/sbom.mjs';
import { PUBLIC_ENTRYPOINTS, PUBLIC_EXPORT_IDS } from './lib/entrypoints.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPORT_PATH = path.join('docs', 'generated', 'release', 'drill-report.json');

/** Public entrypoints the consumer must verify after install.
 * Root/browser/node expose the hard-fork named API (`read`/`exportDocument`).
 * The drill install
 * runs with `--omit=optional` (linkedom/turndown omitted), so node/browser
 * entrypoints are only imported and their named exports checked — parsing
 * paths that would touch the omitted optional dependencies are not exercised
 * here (covered by the post-publish smoke, not the offline drill). */
// ---------------------------------------------------------------------------
// Semver helpers (pure; no dependencies).
// ---------------------------------------------------------------------------

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/;

/** @returns {{major: number, minor: number, patch: number} | null} */
function parseSemver(value) {
	if (typeof value !== 'string') return null;
	const match = SEMVER_RE.exec(value.trim());
	if (!match) return null;
	return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** -1 | 0 | 1 */
function compareSemver(a, b) {
	for (const key of /** @type {const} */ (['major', 'minor', 'patch'])) {
		if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
	}
	return 0;
}

/**
 * Default rollback target: candidate with patch decremented. Returns null when
 * no safe default exists (patch === 0) — the caller must then fail-closed
 * unless an explicit target was provided.
 * @param {{major: number, minor: number, patch: number}} candidate
 */
function defaultRollbackTarget(candidate) {
	if (candidate.patch === 0) return null;
	return `${candidate.major}.${candidate.minor}.${candidate.patch - 1}`;
}

/**
 * npm-style integrity string: `sha512-<base64url-free base64 of digest>`.
 * @param {Buffer} bytes
 */
function sha512Integrity(bytes) {
	return `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
}

// ---------------------------------------------------------------------------
// Drill steps.
// ---------------------------------------------------------------------------

/** Files `npm pack` includes via package.json `files`/built-in rules that
 * must be present in the staging copy besides `dist/` (built in the stage). */
const PACKED_SOURCE_FILES = ['docs/attribution.md', 'README.md', 'LICENSE'];

/** Create an isolated staging copy of the buildable/packable source tree.
 * `node_modules` is symlinked so `tsc` resolves without any install; the
 * shared local `dist/` is deliberately NOT copied or referenced — the stage
 * builds its own from source. Returns the staging root or an error. */
function createStage() {
	const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'defuddle-drill-stage-'));
	try {
		for (const file of ['package.json', 'tsconfig.json', 'tsconfig.node.json']) {
			fs.copyFileSync(path.join(repoRoot, file), path.join(stageRoot, file));
		}
		fs.cpSync(path.join(repoRoot, 'src'), path.join(stageRoot, 'src'), { recursive: true });
		for (const file of PACKED_SOURCE_FILES) {
			const dest = path.join(stageRoot, file);
			fs.mkdirSync(path.dirname(dest), { recursive: true });
			fs.copyFileSync(path.join(repoRoot, file), dest);
		}
		fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(stageRoot, 'node_modules'), 'dir');
		return { stageRoot };
	} catch (err) {
		fs.rmSync(stageRoot, { recursive: true, force: true });
		return { error: `staging copy failed: ${String(err)}` };
	}
}

/** Clean reproducible build of the node target inside the staging copy; the
 * drill never packs a stale local `dist/` because that would make the recorded
 * tarball evidence depend on untracked build state instead of the source tree,
 * and never builds in-place because that would race with concurrent test
 * readers of the shared `dist/`. */
function buildDist(stageRoot) {
	const build = spawnSync('npm', ['run', 'build'], {
		cwd: stageRoot,
		encoding: 'utf8',
		stdio: ['ignore', 'ignore', 'pipe']
	});
	if (build.status !== 0) return { error: `npm run build exited ${String(build.status)}` };
	return {};
}

/** Pack the staging copy into `dir`; returns the tarball path or null. */
function packTarball(stageRoot, dir) {
	const pack = spawnSync('npm', ['pack', '--ignore-scripts', '--pack-destination', dir], {
		cwd: stageRoot,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	});
	if (pack.status !== 0) return { error: `npm pack exited ${String(pack.status)}` };
	/** @type {string|null} */
	let tarball = null;
	for (const stream of [pack.stdout, pack.stderr]) {
		for (const line of stream.split('\n')) {
			const trimmed = line.trim();
			// Only accept a bare filename ("name-x.y.z.tgz"); npm notice lines
			// like "npm notice filename: name.tgz" must not win over stdout.
			if (/^\S+\.tgz$/.test(trimmed)) tarball = path.join(dir, trimmed);
		}
	}
	if (!tarball || !fs.existsSync(tarball)) return { error: 'could not determine packed tarball name' };
	return { tarball };
}

/**
 * Deterministic tamper: flip one byte inside the gzipped stream (never the
 * gzip magic, so the file stays a plausible tarball copy) and verify the
 * recomputed integrity no longer matches the recorded value.
 */
function tamperCopy(tarball, recordedIntegrity) {
	const original = fs.readFileSync(tarball);
	const mutated = Buffer.from(original);
	const offset = Math.min(64, mutated.length - 1);
	mutated[offset] = mutated[offset] ^ 0x01;
	const mutatedIntegrity = sha512Integrity(mutated);
	return {
		integrity: mutatedIntegrity,
		rejected: mutatedIntegrity !== recordedIntegrity
	};
}

/** Install the tarball into a scratch consumer and verify name/version/exports. */
function installAndVerify(tarball, expectedName, expectedVersion) {
	const consumerRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'defuddle-drill-consumer-'));
	const installDir = path.join(consumerRoot, 'consumer');
	fs.mkdirSync(installDir, { recursive: true });
	fs.writeFileSync(
		path.join(installDir, 'package.json'),
		`${JSON.stringify({ name: 'release-drill-consumer', private: true }, null, '\t')}\n`
	);
	try {
		const install = spawnSync(
			'npm',
			[
				'install',
				pathToFile(tarball),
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
			return { status: 'fail', detail: `consumer npm install exited ${String(install.status)}` };
		}

		const installedPkgPath = path.join(installDir, 'node_modules', expectedName, 'package.json');
		if (!fs.existsSync(installedPkgPath)) {
			return { status: 'fail', detail: `installed package ${expectedName} not found in consumer node_modules` };
		}
		const installedPkg = JSON.parse(fs.readFileSync(installedPkgPath, 'utf8'));
		if (installedPkg.name !== expectedName) {
			return { status: 'fail', detail: `installed name "${String(installedPkg.name)}" !== "${expectedName}"` };
		}
		if (installedPkg.version !== expectedVersion) {
			return { status: 'fail', detail: `installed version "${String(installedPkg.version)}" !== "${expectedVersion}"` };
		}

		// Resolve every public entrypoint from the consumer copy. The install
		// omits optional dependencies, so every entrypoint is imported and its
		// export shape checked: named `read`/`exportDocument` for root/browser/
		// node/hardfork.
		/** @type {Array<{id: string, status: string, detail?: string}>} */
		const entrypointResults = [];
		for (const entry of PUBLIC_ENTRYPOINTS) {
			const spec = entry.id === '.' ? expectedName : `${expectedName}/${entry.id.slice(2)}`;
			const assertion = "if (typeof m.read !== 'function' || typeof m.exportDocument !== 'function') process.exit(4);";
			const check = spawnSync(
				process.execPath,
				[
					'--input-type=module',
					'-e',
					`const m = await import(${JSON.stringify(spec)}); ${assertion}`
				],
				{ cwd: installDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
			);
			entrypointResults.push(
				check.status === 0
					? { id: entry.id, status: 'pass' }
					: {
						id: entry.id,
						status: 'fail',
						detail: `import exited ${String(check.status)}: ${check.stderr.trim().split('\n').slice(0, 7).join(' | ')}`
					}
			);
		}
		const failedEntry = entrypointResults.find((r) => r.status === 'fail');
		if (failedEntry) {
			return {
				status: 'fail',
				detail: `entrypoint ${failedEntry.id} not importable from consumer install`,
				entrypoints: entrypointResults
			};
		}
		const missingEntryIds = PUBLIC_EXPORT_IDS.filter(
			(id) => !entrypointResults.some((r) => r.id === id)
		);
		if (missingEntryIds.length > 0) {
			return {
				status: 'fail',
				detail: `entrypoint IDs missing from verification: ${missingEntryIds.join(', ')}`
			};
		}

		const declaredExports = Object.keys(installedPkg.exports ?? {}).sort();
		if (JSON.stringify(declaredExports) !== JSON.stringify(PUBLIC_EXPORT_IDS)) {
			return {
				status: 'fail',
					detail: `export map [${declaredExports.join(', ')}] !== expected [${PUBLIC_EXPORT_IDS.join(', ')}]`
			};
		}
		return {
			status: 'pass',
			detail: 'installed from tarball offline; name/version/exports verified',
			installed: { name: installedPkg.name, version: installedPkg.version, exports: declaredExports },
			entrypoints: entrypointResults
		};
	} finally {
		fs.rmSync(consumerRoot, { recursive: true, force: true });
	}
}

/** Absolute path passed to npm install — never emitted into the report. */
function pathToFile(p) {
	return path.resolve(p);
}

// ---------------------------------------------------------------------------
// Planned operations (displayed only; never executed).
// ---------------------------------------------------------------------------

function plannedOperations(pkgName, candidate, rollbackTarget) {
	return [
		{
			id: 'deprecate',
			command: `npm deprecate ${pkgName}@${candidate} "<reason + recommended version>"`,
			owner: 'package owner (2FA, provenance-capable account)',
			executed: false,
			boundary: 'run only from the tag workflow incident runbook; never from the drill'
		},
		{
			id: 'rollback',
			command: `npm deprecate ${pkgName}@${candidate} "broken — pin ${rollbackTarget}"`,
			owner: 'release owner + package owner jointly',
			executed: false,
			boundary: 'rollback target must be valid semver strictly lower than the candidate (fail-closed)'
		},
		{
			id: 'emergency-patch',
			command: `git checkout <fix branch> && npm run release:pipeline && npm version patch && git tag vX.Y.Z && git push origin vX.Y.Z`,
			owner: 'release owner; security owner sign-off required for security fixes',
			executed: false,
			boundary: 'publish happens only in .github/workflows/release.yml on tag push'
		}
	];
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

function main() {
	const argv = process.argv.slice(2);
	const asJson = argv.includes('--json');
	const write = argv.includes('--write');
	const simulateTamper = argv.includes('--simulate-tamper');

	let rollbackFlag = null;
	const rollbackIdx = argv.indexOf('--rollback-target');
	if (rollbackIdx !== -1) {
		rollbackFlag = argv[rollbackIdx + 1] ?? '';
		if (!rollbackFlag) {
			process.stderr.write('--rollback-target requires a semver value\n');
			process.exit(2);
		}
	}

	const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
	const candidateVersion = typeof pkg.version === 'string' ? pkg.version : '';
	const candidateSemver = parseSemver(candidateVersion);

	/** @type {Array<{id: string, status: string, detail?: string}>} */
	const steps = [];
	let ok = true;
	/** @type {null | {status: string, detail: string, target: string | null}} */
	let rollback = null;
	/** @type {null | {filename: string, sizeBytes: number, integritySha512: string}} */
	let tarballInfo = null;
	/** @type {null | {status: string, detail: string, installed?: object, entrypoints?: object[]}} */
	let consumer = null;
	/** @type {null | {status: string, detail: string, mutatedIntegrity: string, installAttempted: boolean}} */
	let tamper = null;

	const step = (id, status, detail) => {
		steps.push(detail === undefined ? { id, status } : { id, status, detail });
		if (status === 'fail') ok = false;
	};

	// Step 1: rollback target gate (fail-closed, evaluated first).
	if (candidateSemver === null) {
		step('rollback-target', 'fail', `candidate version "${candidateVersion}" is not valid semver`);
		rollback = { status: 'fail', detail: 'invalid candidate version', target: null };
	} else {
		const targetValue = rollbackFlag ?? defaultRollbackTarget(candidateSemver);
		if (targetValue === null) {
			step(
				'rollback-target',
				'fail',
				'no safe default rollback target (candidate patch is 0) — pass an explicit --rollback-target'
			);
			rollback = { status: 'fail', detail: 'missing rollback target', target: null };
		} else {
			const targetSemver = parseSemver(targetValue);
			if (targetSemver === null) {
				step('rollback-target', 'fail', `rollback target "${targetValue}" is not valid semver`);
				rollback = { status: 'fail', detail: 'invalid semver', target: null };
			} else if (compareSemver(targetSemver, candidateSemver) >= 0) {
				step(
					'rollback-target',
					'fail',
					`rollback target "${targetValue}" must be strictly lower than candidate "${candidateVersion}"`
				);
				rollback = { status: 'fail', detail: 'not strictly lower', target: null };
			} else {
				step(
					'rollback-target',
					'pass',
					`${targetValue} < ${candidateVersion} (${rollbackFlag === null ? 'derived default: patch - 1' : 'explicit'})`
				);
				rollback = { status: 'pass', detail: 'valid, strictly lower', target: targetValue };
			}
		}
	}

	// Step 2: clean reproducible build in an isolated staging copy, then pack
	// (offline, ignore-scripts). The shared local `dist/` is never touched.
	let tarballPath = null;
	let stage = null;
	if (ok) {
		const staged = createStage();
		if (staged.error) {
			step('build', 'fail', staged.error);
		} else {
			stage = staged.stageRoot;
			const built = buildDist(stage);
			if (built.error) {
				step('build', 'fail', built.error);
			} else {
				step(
					'build',
					'pass',
					'clean reproducible build (npm run build) in isolated staging copy — local dist/ untouched'
				);
			}
		}
	}
	if (ok) {
		const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'defuddle-drill-'));
		try {
			const packed = packTarball(stage, scratch);
			if (packed.error) {
				step('pack', 'fail', packed.error);
			} else {
				tarballPath = /** @type {string} */ (packed.tarball);
				const bytes = fs.readFileSync(tarballPath);
				tarballInfo = {
					filename: path.basename(tarballPath),
					sizeBytes: bytes.length,
					integritySha512: sha512Integrity(bytes)
				};
				step('pack', 'pass', `packed ${tarballInfo.filename} offline (ignore-scripts)`);
			}

			// Step 3: integrity verification (re-read from disk; must match the
			// recorded value before anything is installed).
			if (ok && tarballPath !== null && tarballInfo !== null) {
				const reread = fs.readFileSync(tarballPath);
				const matches = sha512Integrity(reread) === tarballInfo.integritySha512;
				if (matches) {
					step('integrity', 'pass', 'sha512 recomputed from disk matches recorded integrity');
				} else {
					step('integrity', 'fail', 'sha512 mismatch between recorded and on-disk tarball');
				}
			}

			// Step 3b: deterministic tamper injection. The mutated copy must be
			// rejected by the integrity gate; no install is attempted afterwards.
			if (ok && simulateTamper && tarballPath !== null && tarballInfo !== null) {
				const result = tamperCopy(tarballPath, tarballInfo.integritySha512);
				if (result.rejected) {
					tamper = {
						status: 'pass',
						detail: 'tampered copy rejected by sha512 integrity check before install (fail-closed)',
						mutatedIntegrity: result.integrity,
						installAttempted: false
					};
					step('tamper', 'fail', 'tampered tarball detected: integrity mismatch — install blocked (expected failure)');
					// A detected tamper is the drill's success path for this mode:
					// the gate failed closed, which the report records as a fail
					// step plus a passing tamper result and a non-zero exit.
				} else {
					tamper = {
						status: 'fail',
						detail: 'tampered copy was NOT rejected — integrity gate is broken',
						mutatedIntegrity: result.integrity,
						installAttempted: false
					};
					step('tamper', 'fail', 'tamper injection not rejected by integrity gate');
				}
			}

			// Step 4: consumer install — skipped entirely in tamper mode or after any failure.
			if (ok && !simulateTamper && tarballPath !== null) {
				const result = installAndVerify(
					/** @type {string} */ (tarballPath),
					pkg.name,
					candidateVersion
				);
				consumer = result;
				step('consumer-install', result.status, result.detail);
				if (result.status === 'pass' && result.entrypoints) {
					for (const entry of result.entrypoints) {
						step(`consumer-entrypoint${entry.id}`, entry.status, entry.detail);
					}
				}
			} else if (!simulateTamper && !ok && tarballPath === null) {
				// pack already failed; nothing to install.
			}
		} finally {
			fs.rmSync(scratch, { recursive: true, force: true });
		}
	}
	if (stage !== null) fs.rmSync(stage, { recursive: true, force: true });

	const report = {
		ok,
		mode: simulateTamper ? 'drill-tamper' : 'drill',
		tool: 'scripts/release/release-drill.mjs',
		story: 'RFC-5304/Story-C',
		package: { name: pkg.name, candidateVersion },
		rollback,
		tarball: tarballInfo,
		tamper,
		consumer,
		steps,
		plannedOperations: rollback && rollback.target
			? plannedOperations(pkg.name, candidateVersion, rollback.target)
			: plannedOperations(pkg.name, candidateVersion, '<unresolved>'),
		disclaimer:
			'drill evidence only — no publish, no deprecate, no registry or network access; real releases happen exclusively in the tag workflow',
		provenance: {
			offline: true,
			installFlags: ['--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=optional', '--no-package-lock'],
			tempDirectories: 'created via mkdtemp and always removed in finally',
			publish: 'not performed; .github/workflows/release.yml (tag push) only',
			runbook: 'docs/release-runbook.md'
		}
	};

	if (write) {
		const outPath = path.join(repoRoot, REPORT_PATH);
		fs.mkdirSync(path.dirname(outPath), { recursive: true });
		fs.writeFileSync(outPath, serializeStable(report));
	}

	if (asJson) {
		process.stdout.write(serializeStable(report));
	} else {
		process.stderr.write(`release drill (${report.mode}) ${ok ? 'OK' : 'FAILED (fail-closed)'}\n`);
		for (const s of steps) {
			process.stderr.write(`[${s.status.toUpperCase()}] ${s.id}${s.detail ? ` — ${s.detail}` : ''}\n`);
		}
	}

	if (!ok) process.exit(1);
}

main();
