import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const pipelineScript = resolve(root, 'scripts/release/pipeline.mjs');

interface PipelineStep {
	id: string;
	status: string;
	command: string;
	detail?: string;
}

interface PipelineReport {
	ok: boolean;
	mode: string;
	steps: PipelineStep[];
	provenance: {
		publish: string;
	};
}

function runNode(script: string, args: readonly string[] = []) {
	return spawnSync(process.execPath, [script, ...args], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 2 * 1024 * 1024,
	});
}

function runPipeline(args: readonly string[] = []) {
	return runNode(pipelineScript, args);
}

function parseReport(stdout: string): PipelineReport {
	return JSON.parse(stdout) as PipelineReport;
}

const expectedStepIds = [
	'toolchain',
	'typecheck',
	'lint',
	'security-boundaries',
	'build',
	'test-node',
	'test-jsdom',
	'hard-fork-golden',
	'bundle-size',
	'release-metadata',
	'pack',
	'clean-install-smoke',
];

describe('RFC-5304 Story B reproducible release pipeline', () => {
	test('dry-run JSON is byte-identical, ordered, planned, and never publishes', () => {
		const first = runPipeline(['--dry-run', '--json']);
		const second = runPipeline(['--dry-run', '--json']);

		expect(first.status).toBe(0);
		expect(second.status).toBe(0);
		expect(first.stdout).toBe(second.stdout);

		const report = parseReport(first.stdout);
		expect(report).toMatchObject({ ok: true, mode: 'dry-run' });
		expect(report.steps.map(step => step.id)).toEqual(expectedStepIds);
		expect(report.steps.every(step => step.status === 'planned')).toBe(true);
		expect(report.provenance.publish).toContain('not performed by pipeline');
		expect(first.stdout).not.toContain('npm publish');
	});

	test('simulated build failure fails the step and skips all later steps', () => {
		const result = runPipeline(['--dry-run', '--json', '--simulate-failure', 'build']);
		expect(result.status).toBe(1);

		const report = parseReport(result.stdout);
		const buildIndex = report.steps.findIndex(step => step.id === 'build');
		expect(report.steps[buildIndex]).toMatchObject({
			id: 'build',
			status: 'fail',
		});
		expect(report.steps.slice(buildIndex + 1).every(step => step.status === 'skipped')).toBe(true);
	});

	test('unexplained golden diff fails at the fixture gate and short-circuits the rest', () => {
		const result = runPipeline([
			'--dry-run',
			'--json',
			'--simulate-golden-diff',
			'tests/golden/hard-fork/full-manifest.json',
		]);
		expect(result.status).toBe(1);

		const report = parseReport(result.stdout);
		const fixtureIndex = report.steps.findIndex(step => step.id === 'hard-fork-golden');
		const fixtureStep = report.steps[fixtureIndex];
		if (!fixtureStep) throw new Error('hard-fork-golden step missing from pipeline report');
		expect(fixtureStep).toMatchObject({
			id: 'hard-fork-golden',
			status: 'fail',
		});
		expect(fixtureStep.detail).toContain('unexplained golden diff');
		expect(report.steps.slice(fixtureIndex + 1).every(step => step.status === 'skipped')).toBe(true);
	});

	test('rejects invalid simulated golden paths before running the gate', () => {
		const invalidPaths = [
			'/tmp/example.json',
			'tests/golden/hard-fork/../example.json',
			'tests/golden/hard-fork/',
			'tests/expected/example.md',
			'fixtures/example.html',
			'../escape.json',
		];

		for (const invalidPath of invalidPaths) {
			const result = runPipeline(['--dry-run', '--json', '--simulate-golden-diff', invalidPath]);
			expect(result.status, invalidPath).toBe(2);
			expect(result.stderr, invalidPath).toContain('invalid --simulate-golden-diff path');
		}
	});

	test('retired fixture/intermediate gates are no longer reachable (RFC-6201 Story D)', () => {
		const dryRun = runPipeline(['--dry-run', '--json']);
		expect(dryRun.status).toBe(0);

		const report = parseReport(dryRun.stdout);
		const stepIds = report.steps.map(step => step.id);
		expect(stepIds).not.toContain('fixtures-golden');
		expect(dryRun.stdout).not.toContain('fixtures.test.ts');
		expect(dryRun.stdout).not.toContain('intermediate-golden.test.ts');
		expect(dryRun.stdout).not.toContain('tests/expected/');

		const goldenStep = report.steps.find(step => step.id === 'hard-fork-golden');
		expect(goldenStep?.command).toContain('tests/contract/hard-fork-full-manifest.test.ts');
		expect(goldenStep?.command).not.toContain('tests/fixtures.test.ts');

		// Old gate id and old golden root are rejected by the pipeline CLI.
		const oldStepSimulation = runPipeline(['--dry-run', '--json', '--simulate-failure', 'fixtures-golden']);
		expect(oldStepSimulation.status).toBe(2);
		expect(oldStepSimulation.stderr).toContain('unknown step "fixtures-golden"');

		const oldRootSimulation = runPipeline(['--dry-run', '--json', '--simulate-golden-diff', 'tests/expected/canonical/example.html']);
		expect(oldRootSimulation.status).toBe(2);
		expect(oldRootSimulation.stderr).toContain('invalid --simulate-golden-diff path');
	});

});
