// RFC-5304 Story A / RFC-5302 Story C: `npm pack` dry-run content gate.
// Runs `npm pack --dry-run --ignore-scripts` (offline, no publish, no
// lifecycle hooks) and verifies the tarball would contain the published
// file set: LICENSE, README, package.json, the build output (dist/) and
// docs/attribution.md — and fail-closed rejects repository-internal
// directories (tests, fixtures, src, chrome, storage, …) that must never
// ship. Story B invokes this before publish.
//
// Usage: node scripts/release/check-pack.mjs [--json]
//
// Fail-closed: an npm failure, an unparsable file list, a missing required
// file, or any denied path fails the gate with a non-zero exit.

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { serializeStable } from './lib/sbom.mjs';

const REQUIRED_ENTRIES = /** @type {const} */ ([
	{ pattern: /^(?:package\/)?LICENSE$/, description: 'LICENSE' },
	{ pattern: /^(?:package\/)?README\.md$/, description: 'README.md' },
	{ pattern: /^(?:package\/)?package\.json$/, description: 'package.json' },
	{ pattern: /^(?:package\/)?dist\/.+$/, description: 'build output (dist/)' },
	{ pattern: /^(?:package\/)?docs\/attribution\.md$/, description: 'attribution (docs/attribution.md)' }
]);

/**
 * Repository-internal roots that must never enter the tarball. `docs` is
 * special-cased: only docs/attribution.md may ship; every other docs/ path
 * is denied.
 */
const DENIED_DIRECTORIES = /** @type {const} */ ([
	'tests',
	'fixtures',
	'src',
	'chrome',
	'storage',
	'scripts',
	'website',
	'playground',
	'node_modules',
	'.github'
]);

function main() {
	const json = process.argv.includes('--json');
	const result = spawnSync('npm', ['pack', '--dry-run', '--ignore-scripts'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	});

	if (result.error || result.status !== 0) {
		process.stderr.write(`failed to run npm pack: ${String(result.error ?? `exit ${String(result.status)}`)}\n`);
		if (!json && result.stderr) process.stderr.write(result.stderr);
		process.exit(1);
	}

	// `npm notice` lines look like: "npm notice 1.1kB  LICENSE". npm writes these
	// to stderr, so parse stderr (stdout stays empty).
	const includedFiles = result.stderr
		.split('\n')
		.flatMap((line) => {
			const match = /npm notice\s+[\d.]+[kMG]?B\s+(\S+)/.exec(line);
			return match ? [match[1].replace(/^package\//, '')] : [];
		})
		.sort();

	// Fail-closed: a tarball with no parsable entries means the gate ran blind.
	if (includedFiles.length === 0) {
		const message = 'npm pack emitted no parsable file list — gate cannot verify content\n';
		if (json) {
			process.stdout.write(serializeStable({ ok: false, error: message.trim(), checks: [], denied: [], fileCount: 0 }));
		} else {
			process.stderr.write(message);
		}
		process.exit(1);
	}

	/** @type {Array<{description: string, satisfied: boolean, matches: string[]}>} */
	const checks = REQUIRED_ENTRIES.map((entry) => {
		const matches = includedFiles.filter((f) => entry.pattern.test(f));
		return { description: entry.description, satisfied: matches.length > 0, matches };
	});

	/** @type {Array<{description: string, satisfied: boolean, matches: string[]}>} */
	const denied = DENIED_DIRECTORIES.map((dir) => {
		const matches = includedFiles.filter((f) => f === dir || f.startsWith(`${dir}/`));
		return { description: `no ${dir}/ directory in tarball`, satisfied: matches.length === 0, matches };
	});
	// docs/ is published only for attribution.md; everything else stays internal.
	{
		const matches = includedFiles.filter((f) => f.startsWith('docs/') && f !== 'docs/attribution.md');
		denied.push({
			description: 'no docs/ content in tarball except docs/attribution.md',
			satisfied: matches.length === 0,
			matches
		});
	}

	const ok = checks.every((c) => c.satisfied) && denied.every((c) => c.satisfied);

	if (json) {
		process.stdout.write(
			serializeStable({
				ok,
				story: 'RFC-5304/Story-A',
				checks,
				denied,
				fileCount: includedFiles.length,
				files: includedFiles
			})
		);
	} else {
		for (const check of checks) {
			process.stderr.write(`[${check.satisfied ? 'PASS' : 'FAIL'}] tarball contains ${check.description}\n`);
		}
		for (const check of denied) {
			process.stderr.write(`[${check.satisfied ? 'PASS' : 'FAIL'}] ${check.description}${check.matches.length > 0 ? ` (found: ${check.matches.slice(0, 5).join(', ')}${check.matches.length > 5 ? ', …' : ''})` : ''}\n`);
		}
		process.stderr.write(`tarball would include ${includedFiles.length} file(s)\n`);
	}

	if (!ok) {
		process.stderr.write('pack content gate FAILED (run `npm run build` first)\n');
		process.exit(1);
	}
	process.stderr.write('pack content gate passed\n');
}

main();
