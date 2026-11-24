// RFC-5304 Story B: reproducible release pipeline.
//
// Runs the fixed-order release gate sequence (typecheck -> ... -> provenance).
// Modes:
//   node scripts/release/pipeline.mjs --dry-run             print plan only (no commands)
//   node scripts/release/pipeline.mjs                       execute every step in order
//   node scripts/release/pipeline.mjs --json                machine-readable report on stdout
//   node scripts/release/pipeline.mjs --simulate-failure X  mark step X failed without running it
//
// Invariants:
// - Deterministic output: fixed key order, no timestamps, no absolute paths.
// - Execute mode short-circuits: a failed step skips every later step.
// - The unexplained-golden-diff gate is evaluated even in --dry-run and blocks
//   (non-zero exit) when golden files under tests/golden/hard-fork changed without a
//   matching entry in docs/generated/release/golden-explanations.json.
// - The pipeline never publishes. Publishing stays in the tag-triggered
//   workflow (.github/workflows/release.yml).
// - Only Node built-ins and existing npm scripts; no network, no DOM.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { serializeStable } from './lib/sbom.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GOLDEN_ROOT = 'tests/golden/hard-fork';
const EXPLANATIONS_FILE = path.join('docs', 'generated', 'release', 'golden-explanations.json');

/** Node major version pinned for releases (from .nvmrc, kept in sync with the workflow). */
function readPinnedNodeMajor() {
	const raw = fs.readFileSync(path.join(repoRoot, '.nvmrc'), 'utf8').trim();
	const major = /^(\d+)/.exec(raw);
	if (!major) throw new Error('.nvmrc does not start with a numeric major version');
	return Number(major[1]);
}

function readPkg() {
	return JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
}

function gitOutput(args) {
	const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
	if (result.status !== 0) return null;
	return result.stdout;
}

/** Commit hash of the checkout (deterministic per tree) or 'unknown'. */
function readCommit() {
	const out = gitOutput(['rev-parse', 'HEAD']);
	return out ? out.trim() : 'unknown';
}

/**
 * Fixed-step pipeline definition. Order is part of the contract; do not
 * reorder without an RFC-5304 governance decision.
 * @type {Array<{id: string, command: string, reason: string, env?: Record<string, string>}>}
 */
const STEPS = [
	{
		id: 'toolchain',
		command: 'internal: node major must equal .nvmrc pin',
		reason: 'Releases are built on one pinned Node major (RFC-5304); drift breaks reproducibility.'
	},
	{
		id: 'typecheck',
		command: 'npm run typecheck',
		reason: 'Strict TS across root, tests and website projects; no indexed-access escapes.'
	},
	{
		id: 'lint',
		command: 'npm run lint:types && npm run lint:behaviors',
		reason: 'Type-safety and behavior-contract lints (no `any`, no type-escape assertions).'
	},
	{
		id: 'security-boundaries',
		command: 'npm run lint:innerhtml && npm run lint:boundaries && npm run lint:module-boundaries',
		reason: 'Unsafe innerHTML, host-global and module-boundary checks before any build.'
	},
	{
		id: 'build',
		command: 'npm run build',
		reason: 'Build runtime and declarations before package contract tests resolve dist/.'
	},
	{
		id: 'test-node',
		command: 'npm test',
		reason: 'Primary Node (linkedom) test environment.'
	},
	{
		id: 'test-jsdom',
		command: 'npm run test:jsdom',
		reason: 'Second DOM environment: JSDOM must produce the same extraction behavior.'
	},
	{
		id: 'hard-fork-golden',
		command: 'npm exec -- vitest run tests/contract/hard-fork-full-manifest.test.ts tests/contract/hard-fork-golden.test.ts',
		reason: 'Hard-fork full-manifest and golden contract baseline; guarded by the unexplained-diff gate.',
		env: { TZ: 'UTC' }
	},
	{
		id: 'bundle-size',
		command: 'npm run size',
		reason: 'Gzip budgets for shipped bundles; silent size regressions block the release.'
	},
	{
		id: 'release-metadata',
		command: 'npm run release:metadata',
		reason: 'Story A gate: license, attribution, lockfile sync, dependency licenses and SBOM.'
	},
	{
		id: 'pack',
		command: 'node scripts/release/check-pack.mjs --json',
		reason: 'Tarball content gate: LICENSE, README, attribution, package.json and dist/ must be included; internal directories are denied.'
	},
	{
		id: 'clean-install-smoke',
		command: 'node scripts/release/clean-install-smoke.mjs',
		reason: 'Consume the packed tarball from a scratch directory: no repo files, entrypoints importable.'
	},
];

/**
 * Unexplained-golden-diff gate. Pure local reads (git status/diff + the
 * committed explanations file); evaluated in dry-run and execute mode alike.
 */
function evaluateGoldenGate(simulatedPath, baseRef) {
	const fail = detail => ({ status: 'fail', changed: [], unexplained: [], detail });
	if (!baseRef) return fail('golden base required: pass --golden-base <approved-commit> or GOLDEN_BASE_REF');
	// Resolve to a commit before using it in diff; never treat input as git options.
	const resolved = gitOutput(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`]);
	if (resolved === null) return fail('golden base is not an available commit; fetch its history before verification');
	const base = resolved.trim();
	// Diff against the working tree includes committed, staged and unstaged changes.
	const diff = gitOutput(['diff', '--name-only', '--no-renames', '-z', base, '--', GOLDEN_ROOT]);
	const untracked = gitOutput(['ls-files', '--others', '--exclude-standard', '-z', '--', GOLDEN_ROOT]);
	if (diff === null || untracked === null) return fail('git could not inspect golden changes');
	const changed = [...new Set([
		...diff.split('\0').filter(Boolean),
		...untracked.split('\0').filter(Boolean),
		...(simulatedPath === null ? [] : [simulatedPath]),
	])].sort();

	/** @type {Record<string, unknown>} */
	let explanations = {};
	const explanationsPath = path.join(repoRoot, EXPLANATIONS_FILE);
	if (fs.existsSync(explanationsPath)) {
		try {
			const parsed = JSON.parse(fs.readFileSync(explanationsPath, 'utf8'));
			if (parsed && typeof parsed === 'object' && parsed.explanations && typeof parsed.explanations === 'object') {
				explanations = parsed.explanations;
			}
		} catch {
			return { status: 'fail', changed, unexplained: changed, detail: `${EXPLANATIONS_FILE} is not valid JSON` };
		}
	}

	const unexplained = changed.filter((f) => {
		const entry = explanations[f];
		if (!entry || typeof entry !== 'object') return true;
		const reason = /** @type {Record<string, unknown>} */ (entry).reason;
		return typeof reason !== 'string' || reason.trim() === '';
	});

	const suffix = simulatedPath === null ? '' : ' (includes --simulate-golden-diff injection)';
	if (unexplained.length > 0) {
		return {
			status: 'fail',
			changed,
			unexplained,
			detail: `unexplained golden diff: ${unexplained.join(', ')} — add an entry to ${EXPLANATIONS_FILE} or revert the golden change`
		};
	}
	return {
		status: 'pass',
		changed,
		unexplained: [],
		detail: changed.length === 0 ? 'no golden diffs' : `${changed.length} explained golden change(s)${suffix}`
	};
}

/**
 * Validate a `--simulate-golden-diff <path>` value: only a relative file path
 * directly under tests/golden/hard-fork/ is accepted. Absolute paths, directory
 * traversal ('..' segments), './'-style segments and trailing slashes are
 * rejected. Returns the path when valid, null otherwise.
 * @param {string} value
 * @returns {string | null}
 */
function parseSimulatedGoldenPath(value) {
	if (!value || value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)) return null;
	if (!value.startsWith(`${GOLDEN_ROOT}/`) || value.endsWith('/')) return null;
	const segments = value.split('/');
	if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\0'))) return null;
	return value;
}

/** Internal toolchain check (no shell command). */
function runToolchainStep(pinnedMajor) {
	const actual = Number(process.versions.node.split('.')[0]);
	const ok = actual === pinnedMajor;
	return {
		ok,
		detail: `node ${process.versions.node} vs pinned major ${pinnedMajor}`
	};
}

/**
 * @param {string} command shell command (static constants only; no user input interpolated)
 * @param {Record<string, string>|undefined} env
 */
function runShellStep(command, env) {
	const result = spawnSync(command, {
		shell: true,
		cwd: repoRoot,
		encoding: 'utf8',
		env: { ...process.env, ...(env ?? {}) },
		stdio: ['ignore', 'pipe', 'pipe']
	});
	return {
		ok: result.status === 0,
		detail: `exit code ${String(result.status)}`
	};
}

function buildReport({ mode, ok, steps, goldenGate, toolchain, commit }) {
	const pkg = readPkg();
	return {
		ok,
		mode,
		tool: 'scripts/release/pipeline.mjs',
		story: 'RFC-5304/Story-B',
		package: { name: pkg.name, version: pkg.version },
		toolchain,
		steps,
		goldenDiffGate: goldenGate,
		provenance: {
			pipeline: 'scripts/release/pipeline.mjs',
			gitCommit: commit,
			publish: 'not performed by pipeline; tag-triggered workflow only',
			workflow: '.github/workflows/release.yml',
			attestation: 'actions/attest on packed tarball in workflow',
			artifacts: [
				'docs/generated/release/sbom.json',
				'docs/generated/release/dependencies.json',
				'docs/generated/release/metadata-report.json'
			].sort()
		}
	};
}

function main() {
	const argv = process.argv.slice(2);
	const dryRun = argv.includes('--dry-run');
	const asJson = argv.includes('--json');
	const simulateIdx = argv.indexOf('--simulate-failure');
	let simulateStep = null;
	if (simulateIdx !== -1) {
		const value = argv[simulateIdx + 1];
		if (!value) {
			process.stderr.write('--simulate-failure requires a step id\n');
			process.exit(2);
		}
		if (!STEPS.some((s) => s.id === value)) {
			process.stderr.write(`unknown step "${value}". valid steps: ${STEPS.map((s) => s.id).join(', ')}\n`);
			process.exit(2);
		}
		simulateStep = value;
	}
	const simulateGoldenIdx = argv.indexOf('--simulate-golden-diff');
	let simulateGoldenDiff = null;
	if (simulateGoldenIdx !== -1) {
		const value = argv[simulateGoldenIdx + 1];
		if (!value) {
			process.stderr.write(`--simulate-golden-diff requires a path under ${GOLDEN_ROOT}/\n`);
			process.exit(2);
		}
		simulateGoldenDiff = parseSimulatedGoldenPath(value);
		if (simulateGoldenDiff === null) {
			process.stderr.write(`invalid --simulate-golden-diff path "${value}": must be a relative file path under ${GOLDEN_ROOT}/ (no absolute paths or directory traversal)\n`);
			process.exit(2);
		}
	}
	const mode = dryRun ? 'dry-run' : 'execute';

	const pinnedMajor = readPinnedNodeMajor();
	const commit = readCommit();
	const baseIdx = argv.indexOf('--golden-base');
	if (baseIdx !== -1 && (!argv[baseIdx + 1] || argv[baseIdx + 1].startsWith('--'))) {
		process.stderr.write('--golden-base requires an approved commit or ref\n');
		process.exit(2);
	}
	const goldenGate = evaluateGoldenGate(simulateGoldenDiff, baseIdx === -1 ? process.env.GOLDEN_BASE_REF : argv[baseIdx + 1]);

	/** @type {Array<{id: string, status: string, command: string, reason: string, detail?: string}>} */
	const steps = [];
	let failed = false;
	let ok = true;

	for (const step of STEPS) {
		// The golden gate binds to the hard-fork golden step and blocks even in dry-run.
		const goldenBlocked = step.id === 'hard-fork-golden' && goldenGate.status === 'fail';

		if (failed) {
			steps.push({ id: step.id, status: 'skipped', command: step.command, reason: step.reason, detail: 'previous step failed' });
			continue;
		}

		if (goldenBlocked) {
			steps.push({ id: step.id, status: 'fail', command: step.command, reason: step.reason, detail: goldenGate.detail });
			failed = true;
			ok = false;
			continue;
		}

		if (simulateStep === step.id) {
			steps.push({ id: step.id, status: 'fail', command: step.command, reason: step.reason, detail: 'simulated failure (injected via --simulate-failure)' });
			failed = true;
			ok = false;
			continue;
		}

		if (dryRun) {
			steps.push({ id: step.id, status: 'planned', command: step.command, reason: step.reason });
			continue;
		}

		const result = step.id === 'toolchain' ? runToolchainStep(pinnedMajor) : runShellStep(step.command, step.env);
		steps.push({ id: step.id, status: result.ok ? 'pass' : 'fail', command: step.command, reason: step.reason, detail: result.detail });
		if (!result.ok) {
			failed = true;
			ok = false;
		}
	}

	const toolchain = {
		pinnedNodeMajor: pinnedMajor,
		pinnedBy: '.nvmrc (mirrored by workflow setup-node node-version-file)',
		actualNode: process.versions.node,
		actualNpm: null,
		supportedRange: /** @type {Record<string, unknown>} */ (readPkg().engines)?.node ?? null
	};
	const npmVersion = spawnSync('npm', ['--version'], { encoding: 'utf8' });
	if (npmVersion.status === 0) toolchain.actualNpm = npmVersion.stdout.trim();

	const report = buildReport({ mode, ok, steps, goldenGate, toolchain, commit });

	if (asJson) {
		process.stdout.write(serializeStable(report));
	} else {
		process.stderr.write(`release pipeline (${mode}) ${ok ? 'OK' : 'FAILED'}\n`);
		for (const step of steps) {
			process.stderr.write(`[${step.status.toUpperCase()}] ${step.id}: ${step.command}${step.detail ? ` — ${step.detail}` : ''}\n`);
		}
		if (goldenGate.status === 'fail') {
			process.stderr.write(`golden diff gate: ${goldenGate.detail}\n`);
		}
	}

	if (!ok) process.exit(1);
}

main();
