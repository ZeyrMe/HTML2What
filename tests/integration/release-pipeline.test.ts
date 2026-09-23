import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const pipelineScript = resolve(root, 'scripts/release/pipeline.mjs');
const compatibilityScript = resolve(root, 'scripts/release/compatibility-report.mjs');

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
	'test-node',
	'test-jsdom',
	'fixtures-golden',
	'build',
	'bundle-size',
	'release-metadata',
	'pack',
	'clean-install-smoke',
	'compatibility-report',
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
			'tests/expected/example.md',
		]);
		expect(result.status).toBe(1);

		const report = parseReport(result.stdout);
		const fixtureIndex = report.steps.findIndex(step => step.id === 'fixtures-golden');
		const fixtureStep = report.steps[fixtureIndex];
		if (!fixtureStep) throw new Error('fixtures-golden step missing from pipeline report');
		expect(fixtureStep).toMatchObject({
			id: 'fixtures-golden',
			status: 'fail',
		});
		expect(fixtureStep.detail).toContain('unexplained golden diff');
		expect(report.steps.slice(fixtureIndex + 1).every(step => step.status === 'skipped')).toBe(true);
	});

	test('rejects invalid simulated golden paths before running the gate', () => {
		const invalidPaths = [
			'/tmp/example.md',
			'tests/expected/../example.md',
			'tests/expected/',
			'fixtures/example.md',
			'../escape.md',
		];

		for (const invalidPath of invalidPaths) {
			const result = runPipeline(['--dry-run', '--json', '--simulate-golden-diff', invalidPath]);
			expect(result.status, invalidPath).toBe(2);
			expect(result.stderr, invalidPath).toContain('invalid --simulate-golden-diff path');
		}
	});

	test('reports compatibility across toolchain, DOM, exporters, Profile, and rule ABI', () => {
		const first = runNode(compatibilityScript);
		const second = runNode(compatibilityScript);
		expect(first.status).toBe(0);
		expect(second.status).toBe(0);
		expect(first.stdout).toBe(second.stdout);

		const report = JSON.parse(first.stdout) as {
			node: { pinnedReleaseMajor: number; supportedRange: string };
			dom: {
				adapters: readonly { name: string; version: string | null }[];
				abi: string;
			};
			exporter: { entrypoints: readonly string[]; markdownLegacy: string };
			profile: { schemaVersion: string | null };
			ruleAbi: { status: string };
		};
		const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
			optionalDependencies: Record<string, string>;
		};

		expect(report.node.pinnedReleaseMajor).toBeGreaterThan(0);
		expect(report.node.supportedRange).toBe('>=20');
		expect(report.dom.abi).toContain('standard DOM Document');
		expect(report.dom.adapters).toEqual(expect.arrayContaining([
			expect.objectContaining({ name: 'linkedom', version: packageJson.optionalDependencies.linkedom }),
			expect.objectContaining({ name: 'temml', version: packageJson.optionalDependencies.temml })
		]));
		// RFC-6101 Story C: the legacy markdown renderer dependency is gone.
		expect(report.dom.adapters.map(adapter => adapter.name)).not.toContain('turndown');
		expect(report.exporter.markdownLegacy).toContain('removed per RFC-6101');
		expect(report.exporter.entrypoints).toEqual(['.', './browser', './compatibility', './hardfork', './node']);
		expect(report.profile.schemaVersion).toBe('1.0');
		expect(report.ruleAbi.status).toContain('runtime package loading gate remains pending');
	});
});
