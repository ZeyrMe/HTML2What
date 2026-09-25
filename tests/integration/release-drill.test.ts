import { spawnSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const drillScript = resolve(root, 'scripts/release/release-drill.mjs');
const reportPath = resolve(root, 'docs/generated/release/drill-report.json');

interface DrillStep {
	id: string;
	status: string;
	detail?: string;
}

interface DrillReport {
	ok: boolean;
	mode: string;
	story: string;
	package: { name: string; candidateVersion: string };
	rollback: { status: string; target: string | null };
	tarball: { filename: string; sizeBytes: number; integritySha512: string } | null;
	tamper: { status: string; installAttempted: boolean } | null;
	consumer: {
		status: string;
		installed: { name: string; version: string; exports: string[] };
		entrypoints: { id: string; status: string }[];
	} | null;
	steps: DrillStep[];
	plannedOperations: { id: string; executed: boolean; command: string }[];
	disclaimer: string;
	provenance: { offline: boolean; installFlags: string[]; publish: string };
}

function runDrill(args: readonly string[] = []) {
	return spawnSync(process.execPath, [drillScript, ...args], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 2 * 1024 * 1024,
	});
}

function parseReport(stdout: string): DrillReport {
	return JSON.parse(stdout) as DrillReport;
}

describe('RFC-5304 Story C release drill', () => {
	test('installs the packed tarball offline and records auditable non-publish operations', () => {
		const result = runDrill(['--json']);
		expect(result.status).toBe(0);

		const report = parseReport(result.stdout);
		expect(report).toMatchObject({
			ok: true,
			mode: 'drill',
			story: 'RFC-5304/Story-C',
			package: { name: 'defuddle', candidateVersion: '0.19.4' },
			rollback: { status: 'pass', target: '0.19.3' },
			tarball: { filename: 'defuddle-0.19.4.tgz' },
			consumer: {
				status: 'pass',
				installed: { name: 'defuddle', version: '0.19.4' },
			},
		});
		expect(report.tarball?.sizeBytes).toBeGreaterThan(0);
		expect(report.tarball?.integritySha512).toMatch(/^sha512-[A-Za-z0-9+/]+=*$/);
			expect(report.consumer?.entrypoints).toEqual([
			{ id: '.', status: 'pass' },
			{ id: './browser', status: 'pass' },
			{ id: './node', status: 'pass' },
			{ id: './hardfork', status: 'pass' },
		]);
		expect(report.provenance.offline).toBe(true);
		expect(report.provenance.installFlags).toEqual(expect.arrayContaining([
			'--offline',
			'--ignore-scripts',
			'--no-audit',
			'--no-fund',
		]));
		expect(report.plannedOperations.map(operation => operation.id)).toEqual([
			'deprecate',
			'rollback',
			'emergency-patch',
		]);
		expect(report.plannedOperations.every(operation => !operation.executed)).toBe(true);
		expect(report.disclaimer).toContain('no publish');
		expect(report.provenance.publish).toContain('not performed');
		expect(result.stdout).not.toContain('npm publish');
	});

	test('keeps the generated drill evidence byte-identical across runs', () => {
		const first = runDrill(['--json']);
		const second = runDrill(['--json']);
		expect(first.status).toBe(0);
		expect(second.status).toBe(0);
		expect(first.stdout).toBe(second.stdout);
		expect(first.stdout).toBe(readFileSync(reportPath, 'utf8'));
		expect(first.stdout).not.toMatch(/\/(?:Users|Volumes|tmp)\//);
		expect(first.stdout).not.toMatch(/\b20\d\d-\d\d-\d\d[T ]/);
	});

	const distProbePath = resolve(root, 'dist/constants.js');

	test('report is a pure function of the source tree, not of stale local dist state', () => {
		const clean = runDrill(['--json']);
		expect(clean.status).toBe(0);

		// Corrupt one packed dist file and re-run: the drill must rebuild from
		// source in its isolated staging copy, so the evidence must be
		// byte-identical and must not leak the corrupted artifact's integrity.
		const original = readFileSync(distProbePath);
		try {
			writeFileSync(distProbePath, `${original.toString('utf8')}\n/* stale-local-dist corruption */\n`);
			const stale = runDrill(['--json']);
			expect(stale.status).toBe(0);
			expect(stale.stdout).toBe(clean.stdout);
			expect(stale.stdout).toBe(readFileSync(reportPath, 'utf8'));
		} finally {
			writeFileSync(distProbePath, original);
		}
	});

	test('builds and packs without mutating the shared local dist/', () => {
		// The drill's build/pack must stay isolated so it can never race with
		// concurrent test workers that read the shared `dist/`. Contract: the
		// shared dist contents and modification times are unchanged by a drill
		// run, and the build step records the isolation explicitly.
		const before = statSync(distProbePath);
		const beforeBytes = readFileSync(distProbePath);
		const result = runDrill(['--json']);
		expect(result.status).toBe(0);
		const after = statSync(distProbePath);
		expect(readFileSync(distProbePath)).toEqual(beforeBytes);
		expect(after.mtimeMs).toBe(before.mtimeMs);
		const buildStep = parseReport(result.stdout).steps.find(step => step.id === 'build');
		if (!buildStep) throw new Error('build step missing from drill report');
		expect(buildStep.status).toBe('pass');
		expect(buildStep.detail).toContain('isolated');
	});

	test('detects tampered tarball before any consumer install', () => {
		const result = runDrill(['--json', '--simulate-tamper']);
		expect(result.status).toBe(1);

		const report = parseReport(result.stdout);
		expect(report).toMatchObject({
			ok: false,
			mode: 'drill-tamper',
			tamper: { status: 'pass', installAttempted: false },
			consumer: null,
		});
		const tamperStep = report.steps.find(step => step.id === 'tamper');
		if (!tamperStep) throw new Error('tamper step missing from drill report');
		expect(tamperStep.status).toBe('fail');
		expect(tamperStep.detail).toContain('integrity mismatch');
	});

	test('fails closed for equal, higher, or malformed rollback targets', () => {
		for (const target of ['0.19.4', '0.19.5', 'not-semver']) {
			const result = runDrill(['--json', '--rollback-target', target]);
			expect(result.status, target).toBe(1);
			const report = parseReport(result.stdout);
			expect(report.ok, target).toBe(false);
			expect(report.rollback.status, target).toBe('fail');
			expect(report.tarball, target).toBeNull();
			expect(report.consumer, target).toBeNull();
		}
	});
});
