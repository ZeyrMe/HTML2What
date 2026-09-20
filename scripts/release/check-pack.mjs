// RFC-5304 Story A: `npm pack` dry-run content gate. Runs
// `npm pack --dry-run --ignore-scripts` (offline, no publish, no lifecycle
// hooks) and verifies the tarball would contain LICENSE, README, the build
// output (dist/) and package.json. Story B can invoke this before publish.
//
// Usage: node scripts/release/check-pack.mjs [--json]

import { spawnSync } from 'node:child_process';
import process from 'node:process';

const REQUIRED_ENTRIES = /** @type {const} */ ([
	{ pattern: /^(?:package\/)?LICENSE$/, description: 'LICENSE' },
	{ pattern: /^(?:package\/)?README\.md$/, description: 'README.md' },
	{ pattern: /^(?:package\/)?package\.json$/, description: 'package.json' },
	{ pattern: /^(?:package\/)?dist\/.+$/, description: 'build output (dist/)' }
]);

function main() {
	const json = process.argv.includes('--json');
	const result = spawnSync('npm', ['pack', '--dry-run', '--ignore-scripts'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	});

	if (result.error) {
		process.stderr.write(`failed to run npm pack: ${String(result.error)}\n`);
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

	/** @type {Array<{description: string, satisfied: boolean, matches: string[]}>} */
	const checks = REQUIRED_ENTRIES.map((entry) => {
		const matches = includedFiles.filter((f) => entry.pattern.test(f));
		return { description: entry.description, satisfied: matches.length > 0, matches };
	});

	const ok = checks.every((c) => c.satisfied);

	if (json) {
		process.stdout.write(`${JSON.stringify({ ok, checks, fileCount: includedFiles.length }, null, '\t')}\n`);
	} else {
		for (const check of checks) {
			process.stderr.write(`[${check.satisfied ? 'PASS' : 'FAIL'}] tarball contains ${check.description}\n`);
		}
		process.stderr.write(`tarball would include ${includedFiles.length} file(s)\n`);
	}

	if (result.stderr && !json) process.stderr.write(result.stderr);

	if (!ok) {
		process.stderr.write('pack content gate FAILED (run `npm run build` first)\n');
		process.exit(1);
	}
	process.stderr.write('pack content gate passed\n');
}

main();
